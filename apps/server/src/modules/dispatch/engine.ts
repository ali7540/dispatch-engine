// The dispatch engine (DISPATCH_ENGINE §3–§9): turns an accepted order into an offer to the best rider,
// and reacts to accept / decline / expiry / rider loss. All writes follow INV-1..9:
//   pure decision (domain/dispatch) → atomic rider reservation (Lua) → ONE transaction for
//   decision + offer + order fields + outbox events → delayed jobs for timers.
import { performance } from 'node:perf_hooks';
import type { DeclineReason } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { isUniqueViolation, withTx } from '../../db/pool.ts';
import {
  AUTO_RETRY_SEC,
  MAX_ATTEMPTS,
  MAX_AUTO_RETRIES,
  NO_CANDIDATE_RETRY_SEC,
} from '../../domain/dispatch/config.ts';
import {
  acceptanceProbability,
  heuristicEtaSec,
  istDowOf,
  istHourOf,
  speedFor,
} from '../../domain/dispatch/estimates.ts';
import { HEURISTIC_VERSION } from '../../clients/ml/types.ts';
import type { RiderCandidate } from '../../domain/dispatch/types.ts';
import { DETOUR_FACTOR, type LatLng } from '../../domain/geo.ts';
import { decisionRecord } from '../../domain/dispatch/explain.ts';
import { rankCandidates } from '../../domain/dispatch/scoring.ts';
import type { OrderToDispatch } from '../../domain/dispatch/types.ts';
import { transitionOffer } from '../../domain/offer-state.ts';
import { haversineM } from '../../domain/geo.ts';
import { riderPayoutPaise, roadKm } from '../../domain/pricing.ts';
import { insertEvent } from '../../events/outbox.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { uuidv7 } from '../../lib/ids.ts';
import { jobIds } from '../../jobs/scheduler.ts';
import { applyOrderTransition } from '../orders/transition.ts';
import { completeTask, confirmRider, rebuildRiderState, releaseRider, reserveRider } from '../riders/live-ops.ts';
import { searchEligible } from './candidate-search.ts';
import * as repo from './repo.ts';
import * as etaRepo from '../eta/repo.ts';

export type DispatchEngine = ReturnType<typeof createDispatchEngine>;

export function createDispatchEngine(deps: AppDeps) {
  const { db, redis, clock, jobs, metrics, settings } = deps;
  const log = deps.logger.child({ module: 'dispatch' });
  const offerTtlSec = settings.offerTtlSec;

  /** Release a rider's reservation and close the offer (decline / expire / cancel). */
  async function closeOffer(
    offer: repo.OfferRow,
    to: 'DECLINED' | 'EXPIRED' | 'CANCELLED',
    o: { reason?: string | null; userId?: string | null; exclude: boolean },
  ): Promise<boolean> {
    const now = clock.now();
    const closed = await withTx(db, async (tx) => {
      const row = await repo.closeOfferIf(tx, offer.id, to, now, { declineReason: o.reason ?? null });
      if (!row) return null;
      if (o.exclude) await repo.excludeRider(tx, offer.orderId, offer.riderId);
      await insertEvent(tx, {
        aggregateType: 'offer',
        aggregateId: offer.id,
        type: to === 'DECLINED' ? 'offer.declined' : to === 'EXPIRED' ? 'offer.expired' : 'offer.cancelled',
        payload: { orderId: offer.orderId, riderId: offer.riderId, reason: o.reason ?? null },
        actorUserId: o.userId ?? null,
        at: now,
      });
      return row;
    });
    if (!closed) return false;
    await releaseRider(redis, offer.riderId, offer.id);
    await jobs.cancel(jobIds.offerExpiry(offer.id));
    metrics.offers.inc({ outcome: to.toLowerCase() });
    return true;
  }

  /** Re-run dispatch for an order as soon as the worker picks it up. */
  /** Pickup ETA per candidate: the ML service when ML_ETA_ENABLED (flag stays off until EVAL passes), else none. */
  async function pickupEtas(
    riders: readonly RiderCandidate[],
    pickup: LatLng,
    zoneId: string,
    now: Date,
  ): Promise<{ byRider: Map<string, number>; modelVersion: string }> {
    if (!deps.settings.mlEtaEnabled || riders.length === 0)
      return { byRider: new Map(), modelVersion: HEURISTIC_VERSION };
    const hour = istHourOf(now);
    const dow = istDowOf(now);
    // The model's two live features (T31): each rider's speed over 7 days and the city's over the last hour.
    const [speeds, city] = await Promise.all([
      etaRepo.riderSpeeds7d(
        db,
        riders.map((r) => r.riderId),
        now,
      ),
      etaRepo.citySpeed60m(db, now),
    ]);
    const res = await deps.ml.predictEta(
      riders.map((r) => ({
        from: r.position,
        to: pickup,
        hour,
        dow,
        zoneId,
        riderSpeed7d: speeds.get(r.riderId) ?? null,
        citySpeed60m: city,
      })),
    );
    return { byRider: new Map(riders.map((r, i) => [r.riderId, res.seconds[i]!])), modelVersion: res.modelVersion };
  }

  const scheduleAttempt = (orderId: string, delaySec = 0, data: Record<string, unknown> = {}) =>
    jobs.schedule(
      'dispatch-attempt',
      jobIds.dispatchAttempt(orderId),
      new Date(clock.now().getTime() + delaySec * 1000),
      { orderId, ...data },
    );

  async function exhaust(order: repo.DispatchOrder): Promise<void> {
    const now = clock.now();
    await withTx(db, async (tx) => {
      await applyOrderTransition(tx, order, 'exhaust', {
        actor: 'system',
        userId: null,
        now,
        payload: { attempts: order.dispatchAttempts },
      });
      await repo.insertAlert(tx, {
        type: 'ORDER_UNASSIGNABLE',
        severity: 'critical',
        orderId: order.id,
        message: `No rider accepted order from ${order.restaurantName} after ${order.dispatchAttempts} attempts`,
        at: now,
      });
    });
    if (order.autoRetries < MAX_AUTO_RETRIES) await scheduleAttempt(order.id, AUTO_RETRY_SEC, { autoRetry: true });
    log.warn({ orderId: order.id }, 'order unassignable');
  }

  /**
   * One dispatch attempt: search → score → reserve the best rider → persist decision + offer.
   * Safe to call any number of times: it does nothing unless the order is DISPATCHING without a pending offer.
   */
  async function attempt(
    orderId: string,
    opts: { autoRetry?: boolean } = {},
  ): Promise<'OFFERED' | 'NO_CANDIDATES' | 'RESERVATION_FAILED' | 'SKIPPED'> {
    let order = await repo.findDispatchOrder(db, orderId);
    if (!order) return 'SKIPPED';

    if (order.status === 'CANCELLED' || order.status === 'DELIVERED' || order.status === 'REJECTED') {
      const pending = await repo.pendingOfferForOrder(db, orderId);
      if (pending) await closeOffer(pending, 'CANCELLED', { reason: 'ORDER_CLOSED', exclude: false });
      return 'SKIPPED';
    }
    if (order.status === 'UNASSIGNABLE' && opts.autoRetry) {
      const now = clock.now();
      await withTx(db, (tx) =>
        applyOrderTransition(tx, order!, 'retryDispatch', {
          actor: 'system',
          userId: null,
          now,
          patch: { dispatchAttempts: 0, autoRetries: order!.autoRetries + 1 },
          payload: { autoRetry: order!.autoRetries + 1 },
        }),
      );
      order = (await repo.findDispatchOrder(db, orderId))!;
    }
    if (order.status !== 'DISPATCHING') return 'SKIPPED';
    if (await repo.pendingOfferForOrder(db, orderId)) return 'SKIPPED';
    if (order.dispatchAttempts >= MAX_ATTEMPTS) {
      await exhaust(order);
      return 'SKIPPED';
    }

    const started = performance.now();
    const now = clock.now();
    const config = await repo.getConfig(db);
    const target: OrderToDispatch = {
      orderId: order.id,
      pickup: order.pickup,
      drop: order.drop,
      readyAt: order.readyAt,
      excludedRiderIds: order.excludedRiderIds,
      restaurantId: order.restaurantId,
    };
    const { eligible, radiusM, considered } = await searchEligible(db, redis, target, now.getTime());
    const dropKm = roadKm(order.pickup, order.drop);
    const speed = speedFor(istHourOf(now));
    // Pickup ETAs: the ML model when enabled (one batch call, never throws), else the heuristic (ADR-0008).
    const eta = await pickupEtas(eligible, order.pickup, order.pickupZoneId, now);
    const ranked = rankCandidates(config.strategy, eligible, target, now, config.weights, (r) => ({
      etaPickupSec: eta.byRider.get(r.riderId) ?? heuristicEtaSec(r.position, order!.pickup, speed),
      pAccept: acceptanceProbability({
        rate7d: r.acceptanceRate7d,
        pickupKm: (haversineM(r.position, order!.pickup) * 1.35) / 1000,
        payoutPaise: riderPayoutPaise(0, dropKm),
      }),
    }));

    // Reserve the best rider we can (another order may have grabbed someone a moment ago).
    let chosen: (typeof ranked)[number] | null = null;
    const offerId = uuidv7(now.getTime());
    for (const c of ranked) {
      if ((await reserveRider(redis, c.riderId, offerId, offerTtlSec, now.getTime())) === 'OK') {
        chosen = c;
        break;
      }
    }
    const outcome = chosen ? 'OFFERED' : ranked.length === 0 ? 'NO_CANDIDATES' : 'RESERVATION_FAILED';
    const latencyMs = Math.round((performance.now() - started) * 100) / 100;
    const expiresAt = new Date(now.getTime() + offerTtlSec * 1000);

    try {
      await withTx(db, async (tx) => {
        const attemptNo = await repo.bumpAttempts(tx, order!.id);
        const decisionId = await repo.insertDecision(tx, {
          orderId: order!.id,
          attemptNo,
          strategy: config.strategy,
          configVersion: config.version,
          decidedAt: now,
          latencyMs,
          radiusM,
          candidatesConsidered: considered,
          chosenRiderId: chosen?.riderId ?? null,
          outcome,
          weights: config.weights,
          modelVersions: { eta: eta.modelVersion, acceptance: 'heuristic' },
          candidates: decisionRecord(ranked),
        });
        if (!chosen) return;
        const payout = riderPayoutPaise((chosen.distanceM * 1.35) / 1000, dropKm, chosen.isBatch);
        await repo.insertOffer(tx, {
          id: offerId,
          orderId: order!.id,
          riderId: chosen.riderId,
          decisionId,
          attemptNo,
          isBatch: chosen.isBatch,
          payoutPaise: payout,
          sentAt: now,
          expiresAt,
        });
        await insertEvent(tx, {
          aggregateType: 'offer',
          aggregateId: offerId,
          type: 'offer.sent',
          payload: {
            orderId: order!.id,
            riderId: chosen.riderId,
            expiresAt: expiresAt.toISOString(),
            payoutPaise: payout,
            attemptNo,
          },
          at: now,
        });
      });
    } catch (err) {
      // INV-1 backstop: a concurrent attempt already created the pending offer for this order.
      if (chosen) await releaseRider(redis, chosen.riderId, offerId);
      if (isUniqueViolation(err)) return 'SKIPPED';
      throw err;
    }

    metrics.dispatchDecision.observe({ strategy: config.strategy, outcome }, latencyMs / 1000);
    metrics.dispatchCandidates.observe(ranked.length);
    if (chosen) {
      metrics.offers.inc({ outcome: 'sent' });
      await jobs.schedule('offer-expiry', jobIds.offerExpiry(offerId), expiresAt, { offerId });
      log.info({ orderId, riderId: chosen.riderId, offerId, cost: chosen.cost, latencyMs }, 'offer sent');
    } else {
      await scheduleAttempt(order.id, NO_CANDIDATE_RETRY_SEC);
      log.info({ orderId, outcome, considered }, 'no rider reserved; will retry');
    }
    return outcome;
  }

  return {
    attempt,
    scheduleAttempt,

    /** dispatch-trigger job: ACCEPTED → DISPATCHING at dispatch_at, then first attempt. */
    async trigger(orderId: string): Promise<void> {
      const order = await repo.findDispatchOrder(db, orderId);
      if (!order || order.status !== 'ACCEPTED') return; // cancelled or already dispatching
      const now = clock.now();
      await withTx(db, (tx) =>
        applyOrderTransition(tx, order, 'startDispatch', {
          actor: 'system',
          userId: null,
          now,
          patch: { dispatchingAt: now },
        }),
      );
      await attempt(orderId);
    },

    /** Rider accepts (INV-5). Transaction: offer PENDING→ACCEPTED (not expired) + order DISPATCHING→ASSIGNED. */
    async accept(riderId: string, offerId: string, requestId: string | null) {
      const offer = await repo.findOffer(db, offerId);
      if (!offer || offer.riderId !== riderId) throw notFound('Offer');
      const now = clock.now();
      const check = transitionOffer(offer, 'accept', now);
      if (!check.ok) {
        throw check.error === 'OFFER_EXPIRED'
          ? new AppError('OFFER_EXPIRED', 'This offer has expired')
          : new AppError('OFFER_NOT_PENDING', `This offer is already ${offer.status.toLowerCase()}`);
      }
      const order = await repo.findDispatchOrder(db, offer.orderId);
      if (!order) throw notFound('Order');
      await withTx(db, async (tx) => {
        const row = await repo.closeOfferIf(tx, offer.id, 'ACCEPTED', now, { requireNotExpired: true });
        if (!row) throw new AppError('OFFER_NOT_PENDING', 'This offer is no longer available');
        await insertEvent(tx, {
          aggregateType: 'offer',
          aggregateId: offer.id,
          type: 'offer.accepted',
          payload: { orderId: offer.orderId, riderId },
          actorUserId: riderId,
          requestId,
          at: now,
        });
        await applyOrderTransition(tx, order, 'assign', {
          actor: 'system',
          userId: riderId,
          requestId,
          now,
          patch: { assignedRiderId: riderId, assignedAt: now, riderPayoutPaise: offer.payoutPaise },
          payload: { riderId, offerId },
        });
        // Online ETA monitoring (T31): what we predicted for this rider's trip to the restaurant.
        const rec = offer.decisionId ? await repo.candidateInDecision(tx, offer.decisionId, riderId) : null;
        if (rec && !rec.candidate.isBatch)
          await etaRepo.recordPrediction(tx, {
            orderId: offer.orderId,
            riderId,
            predictedSec: Math.round(rec.candidate.etaPickupSec),
            baselineSec: Math.round((rec.candidate.distanceM * DETOUR_FACTOR) / speedFor(istHourOf(rec.decidedAt))),
            distanceM: rec.candidate.distanceM,
            modelVersion: rec.etaModelVersion,
            at: now,
          });
      });
      await jobs.cancel(jobIds.offerExpiry(offer.id));
      if ((await confirmRider(redis, riderId, offer.id)) === null) {
        log.warn({ riderId, offerId }, 'state_drift: confirm failed in Redis; rebuilding from Postgres');
        await rebuildRiderState(db, redis, now.getTime(), [riderId]);
      }
      metrics.offers.inc({ outcome: 'accepted' });
      return { orderId: offer.orderId };
    },

    async decline(riderId: string, offerId: string, reason: DeclineReason): Promise<void> {
      const offer = await repo.findOffer(db, offerId);
      if (!offer || offer.riderId !== riderId) throw notFound('Offer');
      if (offer.status !== 'PENDING')
        throw new AppError('OFFER_NOT_PENDING', `This offer is already ${offer.status.toLowerCase()}`);
      if (await closeOffer(offer, 'DECLINED', { reason, userId: riderId, exclude: true }))
        await scheduleAttempt(offer.orderId);
    },

    /** offer-expiry job. No-op if the offer was already answered (dispatch-safety.md). */
    async expire(offerId: string): Promise<void> {
      const offer = await repo.findOffer(db, offerId);
      if (!offer || offer.status !== 'PENDING') return;
      const check = transitionOffer(offer, 'expire', clock.now());
      if (!check.ok) {
        // Fired early (clock skew between processes): try again at the real expiry time.
        await jobs.schedule('offer-expiry', jobIds.offerExpiry(offerId), offer.expiresAt, { offerId });
        return;
      }
      if (await closeOffer(offer, 'EXPIRED', { reason: 'NO_RESPONSE', exclude: true }))
        await scheduleAttempt(offer.orderId);
    },

    /** Withdraw a pending offer now (e.g. rider went offline) and look for another rider. */
    async expireNow(offerId: string, reason: string): Promise<void> {
      const offer = await repo.findOffer(db, offerId);
      if (!offer || offer.status !== 'PENDING') return;
      if (await closeOffer(offer, 'CANCELLED', { reason, exclude: true })) await scheduleAttempt(offer.orderId);
    },

    /** Order cancelled/rejected: stop timers, withdraw any pending offer, free the assigned rider. */
    async onOrderClosed(orderId: string, previouslyAssignedRiderId: string | null): Promise<void> {
      await jobs.cancel(jobIds.dispatchTrigger(orderId));
      await jobs.cancel(jobIds.dispatchAttempt(orderId));
      const pending = await repo.pendingOfferForOrder(db, orderId);
      if (pending) await closeOffer(pending, 'CANCELLED', { reason: 'ORDER_CANCELLED', exclude: false });
      if (previouslyAssignedRiderId) await completeTask(redis, previouslyAssignedRiderId, clock.now().getTime());
    },

    /** Assigned rider disappeared (sweeper) or was suspended (ops) before pickup → back to DISPATCHING without them. */
    async riderLost(orderId: string, riderId: string, cause: 'GPS_LOST' | 'SUSPENDED' = 'GPS_LOST'): Promise<void> {
      const order = await repo.findDispatchOrder(db, orderId);
      if (!order || order.status !== 'ASSIGNED' || order.assignedRiderId !== riderId) return;
      const now = clock.now();
      await withTx(db, async (tx) => {
        await applyOrderTransition(tx, order, 'riderLost', {
          actor: 'system',
          userId: null,
          now,
          patch: { assignedRiderId: null, assignedAt: null, dispatchAttempts: 0 },
          payload: { riderId, cause },
        });
        await repo.excludeRider(tx, orderId, riderId);
        await repo.insertAlert(tx, {
          type: 'RIDER_LOST',
          severity: 'warn',
          orderId,
          riderId,
          message:
            cause === 'SUSPENDED'
              ? 'Assigned rider was suspended before pickup; re-dispatching'
              : 'Assigned rider stopped sending GPS before pickup; re-dispatching',
          at: now,
        });
      });
      await completeTask(redis, riderId, now.getTime());
      await scheduleAttempt(orderId);
    },

    /**
     * Ops: take the order away from its rider (ASSIGNED / AT_PICKUP → DISPATCHING), audited (T27, API §7).
     * The current rider is excluded from the new search and released in Redis.
     */
    async reassignByOps(orderId: string, opsUserId: string, reason: string, requestId: string | null): Promise<void> {
      const order = await repo.findDispatchOrder(db, orderId);
      if (!order) throw notFound('Order');
      const previous = order.assignedRiderId;
      const now = clock.now();
      await withTx(db, async (tx) => {
        await applyOrderTransition(tx, order, 'reassign', {
          actor: 'ops',
          userId: opsUserId,
          requestId,
          now,
          patch: { assignedRiderId: null, assignedAt: null, dispatchAttempts: 0 },
          payload: { reason, previousRiderId: previous },
        });
        if (previous) await repo.excludeRider(tx, orderId, previous);
        await repo.insertAudit(tx, {
          actorUserId: opsUserId,
          action: 'REASSIGN',
          targetType: 'order',
          targetId: orderId,
          reason,
          details: { previousRiderId: previous },
          at: now,
        });
      });
      if (previous) await completeTask(redis, previous, now.getTime());
      await scheduleAttempt(orderId);
    },

    /** Ops: UNASSIGNABLE → DISPATCHING (audited), attempts reset. */
    async retryByOps(orderId: string, opsUserId: string, reason: string, requestId: string | null): Promise<void> {
      const order = await repo.findDispatchOrder(db, orderId);
      if (!order) throw notFound('Order');
      const now = clock.now();
      await withTx(db, async (tx) => {
        await applyOrderTransition(tx, order, 'retryDispatch', {
          actor: 'ops',
          userId: opsUserId,
          requestId,
          now,
          patch: { dispatchAttempts: 0 },
          payload: { reason },
        });
        await repo.insertAudit(tx, {
          actorUserId: opsUserId,
          action: 'RETRY_DISPATCH',
          targetType: 'order',
          targetId: orderId,
          reason,
          at: now,
        });
      });
      await scheduleAttempt(orderId);
    },
  };
}
