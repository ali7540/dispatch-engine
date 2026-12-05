// Rider shifts and location ingestion (DISPATCH_ENGINE §2.3, §10). Offers & tasks: Phase 2.
import type { LocationPing, LocationRejectReason, RiderShiftState } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { withTx } from '../../db/pool.ts';
import { validatePing } from '../../domain/location-validation.ts';
import { transitionRider } from '../../domain/rider-state.ts';
import { insertEvent } from '../../events/outbox.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { uuidv7 } from '../../lib/ids.ts';
import * as live from './live-state.ts';
import * as repo from './repo.ts';

export function createRiderService(deps: AppDeps) {
  const { db, redis, clock, settings, metrics } = deps;

  async function activeRider(riderId: string): Promise<repo.RiderRow> {
    const r = await repo.findRider(db, riderId);
    if (!r) throw notFound('Rider');
    if (r.accountStatus !== 'ACTIVE') throw new AppError('RIDER_UNAVAILABLE', 'Rider account is suspended');
    return r;
  }

  /** Validate a ping against the previous accepted one; store it if OK. Returns the rejection reason, if any. */
  async function ingest(
    riderId: string,
    ping: LocationPing,
    state: live.RiderLive,
  ): Promise<LocationRejectReason | null> {
    const recordedAt = new Date(ping.recordedAt);
    const previous =
      state.lat !== null && state.lng !== null && state.lastPingAt !== null
        ? { lat: state.lat, lng: state.lng, recordedAt: new Date(state.lastPingAt) }
        : null;
    const v = validatePing(
      { lat: ping.lat, lng: ping.lng, accuracyM: ping.accuracyM, recordedAt },
      previous,
      clock.now(),
      settings.cityBbox,
    );
    if (!v.ok) {
      metrics.locationPings.inc({ outcome: 'rejected', reason: v.error });
      return v.error;
    }
    await live.writePing(redis, riderId, {
      lat: ping.lat,
      lng: ping.lng,
      accuracyM: ping.accuracyM,
      speedMps: ping.speedMps,
      recordedAtMs: recordedAt.getTime(),
    });
    metrics.locationPings.inc({ outcome: 'accepted', reason: '' });
    // Update the in-memory copy so the next ping in a batch is compared with this one.
    state.lat = ping.lat;
    state.lng = ping.lng;
    state.lastPingAt = recordedAt.getTime();
    return null;
  }

  async function onShiftState(riderId: string): Promise<live.RiderLive> {
    const state = await live.getRiderLive(redis, riderId);
    if (!state || state.status === 'OFFLINE')
      throw new AppError('RIDER_UNAVAILABLE', 'Start a shift before sharing location');
    return state;
  }

  return {
    /** GET /rider/shift (T26): shift from Postgres (the truth), live status and GPS age from Redis. */
    async shiftState(riderId: string): Promise<RiderShiftState> {
      await activeRider(riderId);
      const [shift, state, activeOrders] = await Promise.all([
        repo.openShift(db, riderId),
        live.getRiderLive(redis, riderId),
        repo.activeOrderCount(db, riderId),
      ]);
      const nowMs = clock.now().getTime();
      return {
        onShift: !!shift,
        shiftId: shift?.id ?? null,
        startedAt: shift?.startedAt.toISOString() ?? null,
        status: shift ? (state?.status ?? 'IDLE') : 'OFFLINE',
        activeOrders,
        gpsAgeSec: shift && state?.lastPingAt ? Math.max(0, Math.round((nowMs - state.lastPingAt) / 1000)) : null,
      };
    },

    async startShift(riderId: string, requestId: string | null) {
      const rider = await activeRider(riderId);
      const current = (await live.getRiderLive(redis, riderId)) ?? null;
      const t = transitionRider(
        {
          status: current?.status ?? 'OFFLINE',
          activeOrders: current?.activeOrders ?? 0,
          maxBatch: rider.maxBatch,
          hasPendingOffer: !!current?.pendingOfferId,
        },
        'startShift',
      );
      if (!t.ok) throw new AppError('INVALID_TRANSITION', 'Shift already started', { reason: t.error });
      const now = clock.now();
      const shiftId = uuidv7(now.getTime());
      // Postgres is the truth for orders: a rider swept offline mid-delivery still carries it (E012).
      const activeOrders = await repo.activeOrderCount(db, riderId);
      const status = activeOrders > 0 ? ('BUSY' as const) : ('IDLE' as const);
      await withTx(db, async (tx) => {
        await repo.insertShift(tx, { id: shiftId, riderId, startedAt: now }); // unique index: one open shift (T12 AC6)
        await repo.setLiveStatus(tx, riderId, status);
        await insertEvent(tx, {
          aggregateType: 'rider',
          aggregateId: riderId,
          type: 'rider.shift_started',
          payload: { shiftId },
          actorUserId: riderId,
          requestId,
          at: now,
        });
      });
      await live.setOnShift(redis, riderId, shiftId, rider.maxBatch, now.getTime(), activeOrders);
      return { shiftId, status };
    },

    async endShift(riderId: string, requestId: string | null) {
      const rider = await activeRider(riderId);
      const state = await live.getRiderLive(redis, riderId);
      const activeOrders = await repo.activeOrderCount(db, riderId); // Postgres is the truth for orders
      const t = transitionRider(
        {
          status: state?.status ?? 'OFFLINE',
          activeOrders,
          maxBatch: rider.maxBatch,
          hasPendingOffer: !!state?.pendingOfferId,
        },
        'endShift',
      );
      if (!t.ok) {
        const msg =
          t.error === 'HAS_ACTIVE_ORDERS' ? 'Finish your active deliveries before ending the shift' : 'No shift to end';
        throw new AppError('INVALID_TRANSITION', msg, { reason: t.error });
      }
      const shift = await repo.openShift(db, riderId);
      const now = clock.now();
      await withTx(db, async (tx) => {
        if (shift) await repo.closeShift(tx, shift.id, now);
        await repo.setLiveStatus(tx, riderId, 'OFFLINE');
        await insertEvent(tx, {
          aggregateType: 'rider',
          aggregateId: riderId,
          type: 'rider.shift_ended',
          payload: { shiftId: shift?.id ?? null },
          actorUserId: riderId,
          requestId,
          at: now,
        });
      });
      await live.setOffline(redis, riderId);
      return { shiftId: shift?.id ?? null, status: 'OFFLINE' as const };
    },

    async ping(riderId: string, ping: LocationPing): Promise<void> {
      const state = await onShiftState(riderId);
      const reason = await ingest(riderId, ping, state);
      if (reason) throw new AppError('LOCATION_REJECTED', `Location rejected: ${reason}`, { reason });
    },

    /** Offline buffer upload: pings are validated in order; each accepted one becomes the new "previous". */
    async pingBatch(riderId: string, pings: LocationPing[]) {
      const state = await onShiftState(riderId);
      const sorted = pings
        .map((p, index) => ({ p, index }))
        .sort((a, b) => Date.parse(a.p.recordedAt) - Date.parse(b.p.recordedAt));
      const rejected: { index: number; reason: LocationRejectReason }[] = [];
      let accepted = 0;
      for (const { p, index } of sorted) {
        const reason = await ingest(riderId, p, state);
        if (reason) rejected.push({ index, reason });
        else accepted++;
      }
      return { accepted, rejected: rejected.sort((a, b) => a.index - b.index) };
    },
  };
}
