// Ops live views and rider suspension (T36): GET /ops/riders, GET /ops/zones/:id/stats, POST /ops/riders/:id/suspend.
import type { z } from 'zod';
import type { OpsRiderListItem, OpsRidersQuery, SuspendRiderResponse, ZoneStats, ZoneStatsQuery } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { withTx } from '../../db/pool.ts';
import { insertEvent } from '../../events/outbox.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import type { DispatchEngine } from '../dispatch/engine.ts';
import * as dispatchRepo from '../dispatch/repo.ts';
import { releaseRiderWork } from '../dispatch/rider-work.ts';
import { ridersInBox } from '../riders/live-query.ts';
import { setOffline } from '../riders/live-state.ts';
import * as repo from './repo.ts';

const WINDOW_MIN = { '15m': 15, '1h': 60 } as const;

export function createOpsLiveService(deps: AppDeps, engine: DispatchEngine) {
  const { db, redis, clock, settings } = deps;

  return {
    async listRiders(q: z.output<typeof OpsRidersQuery>): Promise<{ items: OpsRiderListItem[] }> {
      const [minLng, minLat, maxLng, maxLat] = q.bbox ?? [
        settings.cityBbox.minLng,
        settings.cityBbox.minLat,
        settings.cityBbox.maxLng,
        settings.cityBbox.maxLat,
      ];
      const nowMs = clock.now().getTime();
      // With a status filter, read up to 5000 and filter; the GEO index has no status dimension.
      const found = await ridersInBox(redis, { minLng, minLat, maxLng, maxLat }, q.status ? 5000 : q.limit);
      return {
        items: found
          .filter((r) => !q.status || r.status === q.status)
          .slice(0, q.limit)
          .map((r) => ({
            id: r.id,
            lat: r.lat,
            lng: r.lng,
            status: r.status,
            gpsAgeSec: r.lastPingAt === null ? null : Math.max(0, Math.round((nowMs - r.lastPingAt) / 1000)),
            activeOrders: r.activeOrders,
          })),
      };
    },

    async zoneStats(zoneId: string, q: z.output<typeof ZoneStatsQuery>): Promise<ZoneStats> {
      const row = await repo.zoneStats(db, zoneId, clock.now(), WINDOW_MIN[q.window]);
      if (!row) throw notFound('Zone');
      return {
        zoneId,
        window: q.window,
        onlineRiders: row.online,
        idleRiders: row.idle,
        activeOrders: row.active,
        avgPickupEtaSec: row.avg_eta === null ? null : Math.round(row.avg_eta),
        lateOrders: row.late,
      };
    },

    /**
     * Suspend first (Postgres), so dispatch already excludes the rider while their work is handed back; then free
     * the live state last, like the GPS sweeper. Audited `SUSPEND_RIDER`.
     */
    async suspendRider(
      riderId: string,
      opsUserId: string,
      reason: string,
      requestId: string | null,
    ): Promise<SuspendRiderResponse> {
      const rider = await repo.riderRow(db, riderId);
      if (!rider) throw notFound('Rider');
      const now = clock.now();
      await withTx(db, async (tx) => {
        const done = await repo.suspendRider(tx, riderId, now);
        if (!done) throw new AppError('INVALID_TRANSITION', 'Rider is already suspended');
        await insertEvent(tx, {
          aggregateType: 'rider',
          aggregateId: riderId,
          type: 'rider.suspended',
          payload: { reason, shiftId: done.shift_id },
          actorUserId: opsUserId,
          requestId,
          at: now,
        });
        await dispatchRepo.insertAudit(tx, {
          actorUserId: opsUserId,
          action: 'SUSPEND_RIDER',
          targetType: 'rider',
          targetId: riderId,
          reason,
          details: { shiftId: done.shift_id },
          at: now,
        });
      });
      const work = await releaseRiderWork(deps, engine, riderId, {
        kind: 'SUSPENDED',
        opsUserId,
        reason,
        requestId,
      });
      await setOffline(redis, riderId);
      deps.logger.warn({ riderId, opsUserId, ...work }, 'rider suspended by ops');
      return { riderId, accountStatus: 'SUSPENDED', ...work };
    },
  };
}
