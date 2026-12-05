// Ops console use-cases (T27): browse orders, explain a dispatch, reassign, look up riders, read the audit log.
import type {
  AuditEntry,
  DispatchDecision,
  OpsOffer,
  OpsOrderDetail,
  OpsOrderListItem,
  OpsOrdersQuery,
  OpsRiderDetail,
  Zone,
} from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { eventsFor } from '../../events/outbox.ts';
import { notFound } from '../../lib/errors.ts';
import { decodeCursor, encodeCursor } from '../../lib/http.ts';
import * as dispatchRepo from '../dispatch/repo.ts';
import { presentOrder } from '../orders/presenter.ts';
import * as ordersRepo from '../orders/repo.ts';
import { getRiderLive } from '../riders/live-state.ts';
import * as ridersRepo from '../riders/repo.ts';
import * as repo from './repo.ts';

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function offerView(o: dispatchRepo.OfferRow, names: Map<string, string>): OpsOffer {
  return {
    id: o.id,
    riderId: o.riderId,
    riderName: names.get(o.riderId) ?? '',
    attemptNo: o.attemptNo,
    status: o.status,
    isBatch: o.isBatch,
    payoutPaise: o.payoutPaise,
    sentAt: o.sentAt.toISOString(),
    expiresAt: o.expiresAt.toISOString(),
    respondedAt: iso(o.respondedAt),
    declineReason: o.declineReason,
  };
}

export function createOpsService(deps: AppDeps) {
  const { db, redis, clock } = deps;

  return {
    async listOrders(q: OpsOrdersQuery): Promise<{ items: OpsOrderListItem[]; nextCursor: string | null }> {
      const rows = await repo.listOrders(db, {
        now: clock.now(),
        status: q.status,
        zoneId: q.zoneId,
        late: q.late,
        from: q.from,
        to: q.to,
        before: decodeCursor<{ placedAt: string; id: string }>(q.cursor),
        limit: q.limit + 1,
      });
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      return {
        items: page.map((r) => ({
          id: r.id,
          status: r.status,
          restaurantName: r.restaurant_name,
          pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
          pickupZoneId: r.pickup_zone_id,
          dropZoneId: r.drop_zone_id,
          totalPaise: r.total_paise,
          placedAt: r.placed_at.toISOString(),
          promisedAt: iso(r.promised_at),
          deliveredAt: iso(r.delivered_at),
          assignedRider: r.rider_id ? { id: r.rider_id, firstName: (r.rider_name ?? '').split(' ')[0] ?? '' } : null,
          late: r.late,
        })),
        nextCursor:
          rows.length > q.limit && last ? encodeCursor({ placedAt: last.placed_at.toISOString(), id: last.id }) : null,
      };
    },

    async orderDetail(id: string): Promise<OpsOrderDetail> {
      const order = await ordersRepo.findOrder(db, id);
      if (!order) throw notFound('Order');
      const [events, offers, decisions, late] = await Promise.all([
        eventsFor(db, id),
        dispatchRepo.offersForOrder(db, id),
        dispatchRepo.decisionsForOrder(db, id),
        repo.isLate(db, id, clock.now()),
      ]);
      const riderIds = [
        ...offers.map((o) => o.riderId),
        ...decisions.flatMap((d) => d.candidates.map((c) => c.riderId)),
      ];
      const names = await repo.firstNames(db, [...new Set(riderIds)]);
      const decisionViews: DispatchDecision[] = decisions.map((d) => ({
        id: d.id,
        orderId: d.orderId,
        attemptNo: d.attemptNo,
        strategy: d.strategy,
        configVersion: d.configVersion,
        decidedAt: d.decidedAt.toISOString(),
        latencyMs: d.latencyMs,
        radiusM: d.radiusM,
        candidatesConsidered: d.candidatesConsidered,
        chosenRiderId: d.chosenRiderId,
        outcome: d.outcome,
        weights: { ...d.weights },
        modelVersions: d.modelVersions,
        candidates: d.candidates.map((c) => ({ ...c, riderName: names.get(c.riderId) ?? '' })),
      }));
      return {
        ...presentOrder(order, 'ops'),
        pickupZoneId: order.pickupZoneId,
        late,
        timeline: events.map((e) => ({
          type: e.type,
          at: e.createdAt.toISOString(),
          actorUserId: e.actorUserId,
          payload: e.payload,
        })),
        offers: offers.map((o) => offerView(o, names)),
        decisions: decisionViews,
      };
    },

    zones: (): Promise<Zone[]> => repo.listZones(db),

    async riderDetail(id: string): Promise<OpsRiderDetail> {
      const r = await repo.riderRow(db, id);
      if (!r) throw notFound('Rider');
      const [live, offers, activeOrders] = await Promise.all([
        getRiderLive(redis, id),
        repo.recentOffersForRider(db, id),
        ridersRepo.activeOrderCount(db, id),
      ]);
      const nowMs = clock.now().getTime();
      return {
        id: r.id,
        name: r.name,
        vehicle: r.vehicle,
        accountStatus: r.account_status,
        status: r.shift_started_at ? (live?.status ?? r.live_status) : 'OFFLINE',
        location: live?.lat != null && live.lng != null ? { lat: live.lat, lng: live.lng } : null,
        gpsAgeSec: live?.lastPingAt ? Math.max(0, Math.round((nowMs - live.lastPingAt) / 1000)) : null,
        activeOrders,
        shiftStartedAt: iso(r.shift_started_at),
        recentOffers: offers.map((o) => ({
          id: o.id,
          orderId: o.order_id,
          riderId: o.rider_id,
          attemptNo: o.attempt_no,
          status: o.status as OpsOffer['status'],
          isBatch: o.is_batch,
          payoutPaise: o.payout_paise,
          sentAt: o.sent_at.toISOString(),
          expiresAt: o.expires_at.toISOString(),
          respondedAt: iso(o.responded_at),
          declineReason: o.decline_reason,
        })),
      };
    },

    async audit(
      cursor: string | undefined,
      limit: number,
    ): Promise<{ items: AuditEntry[]; nextCursor: string | null }> {
      const rows = await repo.listAudit(db, decodeCursor(cursor), limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: page.map((a) => ({
          id: a.id,
          actorUserId: a.actor_user_id,
          actorName: a.actor_name,
          action: a.action,
          targetType: a.target_type,
          targetId: a.target_id,
          reason: a.reason,
          details: a.details,
          createdAt: a.created_at.toISOString(),
        })),
        nextCursor:
          rows.length > limit && last ? encodeCursor({ createdAt: last.created_at.toISOString(), id: last.id }) : null,
      };
    },
  };
}
