// T08: offer (INV-5) and rider (INV-2) state machines.
import { describe, expect, it } from 'vitest';
import { OFFER_STATUSES } from '@de/shared';
import { transitionOffer } from '../../src/domain/offer-state.ts';
import { transitionRider, type RiderSnapshot } from '../../src/domain/rider-state.ts';

const expiresAt = new Date('2026-12-01T12:00:20Z');
const before = new Date('2026-12-01T12:00:19Z');
const after = new Date('2026-12-01T12:00:20Z');

describe('invariant: INV-5 offer state machine', () => {
  it('only PENDING offers can change', () => {
    for (const status of OFFER_STATUSES.filter((s) => s !== 'PENDING')) {
      for (const action of ['accept', 'decline', 'expire', 'cancel'] as const) {
        const r = transitionOffer({ status, expiresAt }, action, after);
        expect(!r.ok && r.error).toBe('OFFER_NOT_PENDING');
      }
    }
  });

  it('accept at or after expires_at fails even if status is still PENDING', () => {
    expect(transitionOffer({ status: 'PENDING', expiresAt }, 'accept', before).ok).toBe(true);
    const r = transitionOffer({ status: 'PENDING', expiresAt }, 'accept', after);
    expect(!r.ok && r.error).toBe('OFFER_EXPIRED');
  });

  it('expire before expires_at is refused (job fired early)', () => {
    const r = transitionOffer({ status: 'PENDING', expiresAt }, 'expire', before);
    expect(!r.ok && r.error).toBe('OFFER_NOT_EXPIRED_YET');
    expect(transitionOffer({ status: 'PENDING', expiresAt }, 'expire', after).ok).toBe(true);
  });
});

const rider = (over: Partial<RiderSnapshot> = {}): RiderSnapshot => ({
  status: 'IDLE',
  activeOrders: 0,
  maxBatch: 2,
  hasPendingOffer: false,
  ...over,
});

describe('invariant: INV-2 rider state machine', () => {
  it('start shift only from OFFLINE', () => {
    expect(transitionRider(rider({ status: 'OFFLINE' }), 'startShift')).toEqual({
      ok: true,
      value: { status: 'IDLE', activeOrders: 0, hasPendingOffer: false },
    });
    expect(transitionRider(rider(), 'startShift').ok).toBe(false);
  });

  it('cannot end shift with active orders or a pending offer', () => {
    const busy = transitionRider(rider({ status: 'BUSY', activeOrders: 1 }), 'endShift');
    expect(!busy.ok && busy.error).toBe('HAS_ACTIVE_ORDERS');
    const reserved = transitionRider(rider({ status: 'RESERVED', hasPendingOffer: true }), 'endShift');
    expect(!reserved.ok && reserved.error).toBe('HAS_PENDING_OFFER');
  });

  it('reserve refuses a second pending offer and respects capacity', () => {
    const r1 = transitionRider(rider(), 'reserve');
    expect(r1.ok && r1.value.status).toBe('RESERVED');
    const again = transitionRider(rider({ status: 'RESERVED', hasPendingOffer: true }), 'reserve');
    expect(!again.ok && again.error).toBe('HAS_PENDING_OFFER');
    const full = transitionRider(rider({ status: 'BUSY', activeOrders: 2 }), 'reserve');
    expect(!full.ok && full.error).toBe('AT_CAPACITY');
    const batch = transitionRider(rider({ status: 'BUSY', activeOrders: 1 }), 'reserve');
    expect(batch.ok).toBe(true);
  });

  it('confirm adds an active order; release returns to IDLE or BUSY', () => {
    const confirmed = transitionRider(rider({ status: 'RESERVED', hasPendingOffer: true }), 'confirm');
    expect(confirmed.ok && confirmed.value).toEqual({ status: 'BUSY', activeOrders: 1, hasPendingOffer: false });
    const releasedIdle = transitionRider(rider({ status: 'RESERVED', hasPendingOffer: true }), 'release');
    expect(releasedIdle.ok && releasedIdle.value.status).toBe('IDLE');
    const releasedBusy = transitionRider(
      rider({ status: 'RESERVED', activeOrders: 1, hasPendingOffer: true }),
      'release',
    );
    expect(releasedBusy.ok && releasedBusy.value.status).toBe('BUSY');
  });

  it('completeTask decrements and becomes IDLE at zero', () => {
    const r = transitionRider(rider({ status: 'BUSY', activeOrders: 1 }), 'completeTask');
    expect(r.ok && r.value).toEqual({ status: 'IDLE', activeOrders: 0, hasPendingOffer: false });
    const none = transitionRider(rider(), 'completeTask');
    expect(!none.ok && none.error).toBe('NO_ACTIVE_ORDERS');
  });
});
