// Batching rules (DISPATCH_ENGINE §7, T21): may a BUSY rider take a second order from the same restaurant?
// Pure: used by the server's candidate search and by the offline simulator.
import { haversineM, type LatLng } from '../geo.ts';

export const BATCH_READY_WINDOW_SEC = 300;
export const BATCH_MAX_DETOUR_M = 1500;
/** Combined trip may be at most this much longer than doing the two drops from the restaurant separately. */
export const BATCH_MAX_ROUTE_RATIO = 1.4;

export interface ActiveOrderForBatch {
  restaurantId: string;
  pickup: LatLng;
  drop: LatLng;
  readyAt: Date;
  pickedUp: boolean;
}

export interface NewOrderForBatch {
  restaurantId: string;
  pickup: LatLng;
  drop: LatLng;
  readyAt: Date;
}

export type BatchRejection =
  | 'NOT_ONE_ACTIVE'
  | 'DIFFERENT_RESTAURANT'
  | 'ALREADY_PICKED_UP'
  | 'READY_TIMES_TOO_FAR'
  | 'DROPS_TOO_FAR'
  | 'ROUTE_TOO_LONG'
  | 'NO_CAPACITY';

export function batchRejection(
  active: readonly ActiveOrderForBatch[],
  next: NewOrderForBatch,
  maxBatch: number,
): BatchRejection | null {
  if (maxBatch < 2) return 'NO_CAPACITY';
  if (active.length !== 1) return 'NOT_ONE_ACTIVE';
  const cur = active[0]!;
  if (cur.restaurantId !== next.restaurantId) return 'DIFFERENT_RESTAURANT';
  if (cur.pickedUp) return 'ALREADY_PICKED_UP';
  if (Math.abs(cur.readyAt.getTime() - next.readyAt.getTime()) > BATCH_READY_WINDOW_SEC * 1000)
    return 'READY_TIMES_TOO_FAR';
  const between = haversineM(cur.drop, next.drop);
  if (between > BATCH_MAX_DETOUR_M) return 'DROPS_TOO_FAR';
  // Combined: restaurant → nearer drop → farther drop. Separate: restaurant → each drop.
  const d1 = haversineM(cur.pickup, cur.drop);
  const d2 = haversineM(next.pickup, next.drop);
  const combined = Math.min(d1, d2) + between;
  if (combined > BATCH_MAX_ROUTE_RATIO * Math.max(d1, d2)) return 'ROUTE_TOO_LONG';
  return null;
}
