// Customer tracking view (GET /orders/:id/tracking, T24): status timeline, the rider's live position
// while they carry the order, and an estimate of when it reaches the door.
import { ACTIVE_RIDER_ORDER_STATUSES, type OrderStatus, type OrderTracking } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { heuristicEtaSec, istHourOf, speedFor } from '../../domain/dispatch/estimates.ts';
import type { LatLng } from '../../domain/geo.ts';
import { eventsFor } from '../../events/outbox.ts';
import { getRiderLive } from '../riders/live-state.ts';
import type { OrderRow } from './repo.ts';

/** Outbox event type → the status it moved the order into. Other events (food ready, prep change) are not steps. */
const STEP: Partial<Record<string, OrderStatus>> = {
  'order.placed': 'PLACED',
  'order.accepted': 'ACCEPTED',
  'order.rejected': 'REJECTED',
  'order.dispatching': 'DISPATCHING',
  'order.unassignable': 'UNASSIGNABLE',
  'order.assigned': 'ASSIGNED',
  'order.at_pickup': 'AT_PICKUP',
  'order.picked_up': 'PICKED_UP',
  'order.delivered': 'DELIVERED',
  'order.cancelled': 'CANCELLED',
};

const firstName = (name: string | null) => (name ? name.split(' ')[0]! : '');

/**
 * Seconds until the door. With a live rider position: rider → next stop (+ waiting for the food, + pickup → drop
 * if not picked up yet), at the hour's speed (same speed table as the engine; REVIEW_T13-T22 finding 7).
 * Without one: time left until the promise. Null once delivered or cancelled.
 */
export function etaToDoorSec(o: OrderRow, riderAt: LatLng | null, now: Date): number | null {
  if (['DELIVERED', 'CANCELLED', 'REJECTED'].includes(o.status)) return null;
  const speed = speedFor(istHourOf(now));
  if (riderAt && ACTIVE_RIDER_ORDER_STATUSES.includes(o.status)) {
    if (o.status === 'PICKED_UP') return heuristicEtaSec(riderAt, o.drop, speed);
    const toPickup = heuristicEtaSec(riderAt, o.pickup, speed);
    const readyAt = o.foodReadyAt ?? o.readyAtEstimate;
    const foodWait = readyAt ? Math.max(0, (readyAt.getTime() - now.getTime()) / 1000 - toPickup) : 0;
    return Math.round(toPickup + foodWait + heuristicEtaSec(o.pickup, o.drop, speed));
  }
  return o.promisedAt ? Math.max(0, Math.round((o.promisedAt.getTime() - now.getTime()) / 1000)) : null;
}

export async function buildTracking(deps: AppDeps, o: OrderRow): Promise<OrderTracking> {
  const now = deps.clock.now();
  const events = await eventsFor(deps.db, o.id);
  const timeline = events.flatMap((e) => {
    const status = STEP[e.type];
    return status ? [{ status, at: e.createdAt.toISOString() }] : [];
  });

  // Privacy: the customer sees the rider only while that rider is on the way with this order.
  let rider: OrderTracking['rider'] = null;
  let riderAt: LatLng | null = null;
  if (o.assignedRiderId && ACTIVE_RIDER_ORDER_STATUSES.includes(o.status)) {
    const live = await getRiderLive(deps.redis, o.assignedRiderId);
    riderAt = live?.lat != null && live.lng != null ? { lat: live.lat, lng: live.lng } : null;
    rider = {
      firstName: firstName(o.assignedRiderName),
      location: riderAt,
      lastPingAt: live?.lastPingAt ? new Date(live.lastPingAt).toISOString() : null,
    };
  }

  return {
    orderId: o.id,
    status: o.status,
    version: o.version,
    restaurant: { name: o.restaurantName, location: o.pickup },
    drop: o.drop,
    foodReadyAt: o.foodReadyAt?.toISOString() ?? null,
    promisedAt: o.promisedAt?.toISOString() ?? null,
    rider,
    etaToDoorSec: etaToDoorSec(o, riderAt, now),
    timeline,
  };
}
