// Rider live-availability state machine — docs/DISPATCH_ENGINE.md §2.3, invariant INV-2.
// The live copy is in Redis (hash de:rider:{id}); Postgres riders.live_status mirrors it.
import type { RiderLiveStatus } from '@de/shared';
import { err, ok, type Result } from './result.ts';

export interface RiderSnapshot {
  status: RiderLiveStatus;
  activeOrders: number;
  maxBatch: number;
  hasPendingOffer: boolean;
}

export type RiderAction = 'startShift' | 'endShift' | 'reserve' | 'release' | 'confirm' | 'completeTask' | 'goOffline';

export type RiderError =
  | 'ALREADY_ON_SHIFT'
  | 'NOT_ON_SHIFT'
  | 'HAS_ACTIVE_ORDERS'
  | 'AT_CAPACITY'
  | 'HAS_PENDING_OFFER'
  | 'NOT_RESERVED'
  | 'NO_ACTIVE_ORDERS';

export interface RiderNext {
  status: RiderLiveStatus;
  activeOrders: number;
  hasPendingOffer: boolean;
}

/** Status a rider settles into when they have no pending offer. */
const restingStatus = (activeOrders: number): RiderLiveStatus => (activeOrders > 0 ? 'BUSY' : 'IDLE');

export function transitionRider(r: RiderSnapshot, action: RiderAction): Result<RiderNext, RiderError> {
  switch (action) {
    case 'startShift':
      if (r.status !== 'OFFLINE') return err('ALREADY_ON_SHIFT');
      return ok({ status: 'IDLE', activeOrders: 0, hasPendingOffer: false });

    case 'endShift':
      if (r.status === 'OFFLINE') return err('NOT_ON_SHIFT');
      if (r.activeOrders > 0) return err('HAS_ACTIVE_ORDERS');
      if (r.hasPendingOffer) return err('HAS_PENDING_OFFER');
      return ok({ status: 'OFFLINE', activeOrders: 0, hasPendingOffer: false });

    case 'reserve': // an offer is being sent (IDLE, or BUSY with spare capacity for a batch)
      if (r.status === 'OFFLINE') return err('NOT_ON_SHIFT');
      if (r.hasPendingOffer || r.status === 'RESERVED') return err('HAS_PENDING_OFFER');
      if (r.activeOrders >= r.maxBatch) return err('AT_CAPACITY');
      return ok({ status: 'RESERVED', activeOrders: r.activeOrders, hasPendingOffer: true });

    case 'release': // offer declined / expired / cancelled
      if (r.status !== 'RESERVED') return err('NOT_RESERVED');
      return ok({ status: restingStatus(r.activeOrders), activeOrders: r.activeOrders, hasPendingOffer: false });

    case 'confirm': // offer accepted
      if (r.status !== 'RESERVED') return err('NOT_RESERVED');
      return ok({ status: 'BUSY', activeOrders: r.activeOrders + 1, hasPendingOffer: false });

    case 'completeTask': // delivered, cancelled or unassigned
      if (r.activeOrders <= 0) return err('NO_ACTIVE_ORDERS');
      return ok({
        status: r.status === 'RESERVED' ? 'RESERVED' : restingStatus(r.activeOrders - 1),
        activeOrders: r.activeOrders - 1,
        hasPendingOffer: r.hasPendingOffer,
      });

    case 'goOffline': // stale GPS sweeper (§9) — orders are handled by the caller
      return ok({ status: 'OFFLINE', activeOrders: 0, hasPendingOffer: false });
  }
}
