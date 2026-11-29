// Offer state machine — docs/DISPATCH_ENGINE.md §2.2, invariant INV-5.
// All transitions start from PENDING; every target state is terminal.
import type { DomainEventType, OfferStatus } from '@de/shared';
import { err, ok, type Result } from './result.ts';

export type OfferAction = 'accept' | 'decline' | 'expire' | 'cancel';

const TARGET: Record<OfferAction, { to: OfferStatus; event: DomainEventType }> = {
  accept: { to: 'ACCEPTED', event: 'offer.accepted' },
  decline: { to: 'DECLINED', event: 'offer.declined' },
  expire: { to: 'EXPIRED', event: 'offer.expired' },
  cancel: { to: 'CANCELLED', event: 'offer.cancelled' },
};

export interface OfferSnapshot {
  status: OfferStatus;
  expiresAt: Date;
}

export type OfferError = 'OFFER_NOT_PENDING' | 'OFFER_EXPIRED' | 'OFFER_NOT_EXPIRED_YET';

export function transitionOffer(
  offer: OfferSnapshot,
  action: OfferAction,
  now: Date,
): Result<{ to: OfferStatus; event: DomainEventType }, OfferError> {
  if (offer.status !== 'PENDING') return err('OFFER_NOT_PENDING');
  // Accept checks the clock, not just the status: the expiry job may not have run yet (INV-5).
  if (action === 'accept' && now.getTime() >= offer.expiresAt.getTime()) return err('OFFER_EXPIRED');
  if (action === 'expire' && now.getTime() < offer.expiresAt.getTime()) return err('OFFER_NOT_EXPIRED_YET');
  return ok(TARGET[action]);
}
