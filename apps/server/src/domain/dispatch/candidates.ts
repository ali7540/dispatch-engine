// Who may receive an offer at all? (DISPATCH_ENGINE §4). Pure filter, no ranking.
import { GPS_STALE_SEC } from './config.ts';
import type { OrderToDispatch, RiderCandidate } from './types.ts';

export type ExclusionReason =
  | 'STALE_GPS'
  | 'OFFLINE'
  | 'SUSPENDED'
  | 'PENDING_OFFER'
  | 'AT_CAPACITY'
  | 'BUSY_NOT_BATCHABLE'
  | 'EXCLUDED_FOR_ORDER';

/** Why a rider can't be offered this order, or null if they can. */
export function exclusionReason(r: RiderCandidate, order: OrderToDispatch): ExclusionReason | null {
  if (r.suspended) return 'SUSPENDED';
  if (r.status === 'OFFLINE') return 'OFFLINE';
  if (order.excludedRiderIds.includes(r.riderId)) return 'EXCLUDED_FOR_ORDER';
  if (r.gpsAgeSec > GPS_STALE_SEC) return 'STALE_GPS'; // INV-6
  if (r.hasPendingOffer || r.status === 'RESERVED') return 'PENDING_OFFER';
  if (r.activeOrders >= r.maxBatch) return 'AT_CAPACITY';
  if (r.status === 'BUSY' && (r.batchRemainingSec === undefined || r.batchRemainingSec === null)) return 'BUSY_NOT_BATCHABLE';
  return null;
}

export function filterCandidates(riders: readonly RiderCandidate[], order: OrderToDispatch): RiderCandidate[] {
  return riders.filter((r) => exclusionReason(r, order) === null);
}
