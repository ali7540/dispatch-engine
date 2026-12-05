// Pure helpers for the restaurant order queue (tested in restaurant.test.tsx).
import type { Order } from '@de/shared';

export type Lane = 'new' | 'preparing' | 'ready' | 'done';

/** Which lane an order belongs in. Ready = food marked ready, still waiting for (or with) the rider. */
export function laneOf(o: Order): Lane {
  if (o.status === 'PLACED') return 'new';
  if (['DELIVERED', 'CANCELLED', 'REJECTED', 'PICKED_UP'].includes(o.status)) return 'done';
  return o.foodReadyAt ? 'ready' : 'preparing';
}

export function groupByLane(orders: Order[]): Record<Lane, Order[]> {
  const lanes: Record<Lane, Order[]> = { new: [], preparing: [], ready: [], done: [] };
  for (const o of orders) lanes[laneOf(o)].push(o);
  // Oldest first in the working lanes (first come, first served); newest first in "done".
  for (const l of ['new', 'preparing', 'ready'] as const) lanes[l].sort((a, b) => a.placedAt.localeCompare(b.placedAt));
  return lanes;
}

/** Can the kitchen still mark it ready / change the prep time? (server: ACCEPTED..AT_PICKUP and not ready) */
export const canMarkReady = (o: Order) =>
  ['ACCEPTED', 'DISPATCHING', 'UNASSIGNABLE', 'ASSIGNED', 'AT_PICKUP'].includes(o.status) && !o.foodReadyAt;

/** Upserts by id, keeping the higher version (socket events can arrive before or after a refetch). */
export function upsertOrder(list: Order[], o: Order): Order[] {
  const i = list.findIndex((x) => x.id === o.id);
  if (i === -1) return [o, ...list];
  if (list[i]!.version >= o.version) return list;
  return list.map((x, j) => (j === i ? o : x));
}
