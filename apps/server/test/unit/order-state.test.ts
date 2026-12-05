// T08: exhaustive tests for the order state machine (every state × action pair) + INV-7 guards.
import { describe, expect, it } from 'vitest';
import { ORDER_STATUSES, type OrderStatus } from '@de/shared';
import {
  CANCEL_RULES,
  ORDER_RULES,
  PICKUP_GEOFENCE_M,
  DROP_GEOFENCE_M,
  canChangePrepTime,
  canMarkReady,
  transitionOrder,
  type OrderAction,
  type Actor,
} from '../../src/domain/order-state.ts';

const READY = new Date('2026-12-01T12:00:00Z');
const NON_CANCEL_ACTIONS = Object.keys(ORDER_RULES) as Exclude<OrderAction, 'cancel'>[];
const ACTORS: Actor[] = ['customer', 'restaurant', 'rider', 'ops', 'system'];

/** Context that satisfies every guard, so only the state/actor rules decide. */
const happyCtx = (actor: Actor) => ({ actor, distanceToPickupM: 10, distanceToDropM: 10 });

describe('order state machine', () => {
  const pairs = ORDER_STATUSES.flatMap((s) => NON_CANCEL_ACTIONS.map((a) => [s, a] as const));

  it(`covers all ${pairs.length} (state, action) pairs for non-cancel actions`, () => {
    for (const [status, action] of pairs) {
      const rule = ORDER_RULES[action];
      const actor = rule.actors[0]!;
      const r = transitionOrder({ status, foodReadyAt: READY }, action, happyCtx(actor));
      if (rule.from.includes(status)) {
        expect(r.ok, `${status} --${action}--> should be allowed`).toBe(true);
        if (r.ok) expect(r.value.to).toBe(rule.to);
      } else {
        expect(r.ok, `${status} --${action}--> should be rejected`).toBe(false);
        if (!r.ok) expect(r.error.reason).toBe('NOT_ALLOWED_FROM_STATE');
      }
    }
  });

  it('rejects every actor that is not listed for an action', () => {
    for (const action of NON_CANCEL_ACTIONS) {
      const rule = ORDER_RULES[action];
      const status = rule.from[0]!;
      for (const actor of ACTORS.filter((a) => !rule.actors.includes(a))) {
        const r = transitionOrder({ status, foodReadyAt: READY }, action, happyCtx(actor));
        expect(r.ok, `${actor} must not ${action}`).toBe(false);
        if (!r.ok) expect(r.error.reason).toBe('ACTOR_NOT_ALLOWED');
      }
    }
  });

  it(`covers cancel for all ${ORDER_STATUSES.length * ACTORS.length} (state, actor) pairs`, () => {
    for (const status of ORDER_STATUSES) {
      for (const actor of ACTORS) {
        const allowed = CANCEL_RULES[status]?.includes(actor) ?? false;
        const r = transitionOrder({ status, foodReadyAt: null }, 'cancel', { actor });
        expect(r.ok, `${actor} cancel from ${status}`).toBe(allowed);
        if (r.ok) expect(r.value.to).toBe('CANCELLED');
      }
    }
  });

  it('terminal states allow nothing', () => {
    const terminal: OrderStatus[] = ['DELIVERED', 'CANCELLED', 'REJECTED'];
    for (const status of terminal) {
      for (const action of [...NON_CANCEL_ACTIONS, 'cancel' as const]) {
        for (const actor of ACTORS) {
          expect(transitionOrder({ status, foodReadyAt: READY }, action, happyCtx(actor)).ok).toBe(false);
        }
      }
    }
  });

  it('cancel releases the rider only when one is attached', () => {
    const assigned = transitionOrder({ status: 'ASSIGNED', foodReadyAt: null }, 'cancel', { actor: 'ops' });
    const placed = transitionOrder({ status: 'PLACED', foodReadyAt: null }, 'cancel', { actor: 'customer' });
    expect(assigned.ok && assigned.value.effects).toEqual(['CANCEL_DISPATCH', 'RELEASE_RIDER']);
    expect(placed.ok && placed.value.effects).toEqual(['CANCEL_DISPATCH']);
  });

  it('accept schedules dispatch and emits order.accepted', () => {
    const r = transitionOrder({ status: 'PLACED', foodReadyAt: null }, 'accept', { actor: 'restaurant' });
    expect(r.ok && r.value).toEqual({
      from: 'PLACED',
      to: 'ACCEPTED',
      event: 'order.accepted',
      effects: ['SCHEDULE_DISPATCH'],
    });
  });
});

describe('invariant: INV-7 pickup/drop guards', () => {
  it('pickedUp fails when food is not ready', () => {
    const r = transitionOrder({ status: 'AT_PICKUP', foodReadyAt: null }, 'pickedUp', happyCtx('rider'));
    expect(!r.ok && r.error.reason).toBe('FOOD_NOT_READY');
  });

  it('pickedUp fails outside the 150 m pickup geofence and reports the distance', () => {
    const r = transitionOrder({ status: 'AT_PICKUP', foodReadyAt: READY }, 'pickedUp', {
      actor: 'rider',
      distanceToPickupM: PICKUP_GEOFENCE_M + 0.6,
    });
    expect(!r.ok && r.error.reason).toBe('OUTSIDE_PICKUP_GEOFENCE');
    expect(!r.ok && r.error.distanceM).toBe(151);
  });

  it('pickedUp succeeds exactly at the geofence boundary', () => {
    const r = transitionOrder({ status: 'AT_PICKUP', foodReadyAt: READY }, 'pickedUp', {
      actor: 'rider',
      distanceToPickupM: PICKUP_GEOFENCE_M,
    });
    expect(r.ok).toBe(true);
  });

  it('arrivedPickup without a fresh location fails', () => {
    const r = transitionOrder({ status: 'ASSIGNED', foodReadyAt: null }, 'arrivedPickup', { actor: 'rider' });
    expect(!r.ok && r.error.reason).toBe('NO_FRESH_LOCATION');
  });

  it('delivered fails outside the 200 m drop geofence', () => {
    const r = transitionOrder({ status: 'PICKED_UP', foodReadyAt: READY }, 'delivered', {
      actor: 'rider',
      distanceToDropM: DROP_GEOFENCE_M + 50,
    });
    expect(!r.ok && r.error.reason).toBe('OUTSIDE_DROP_GEOFENCE');
  });

  it('delivered inside the geofence releases the rider', () => {
    const r = transitionOrder({ status: 'PICKED_UP', foodReadyAt: READY }, 'delivered', {
      actor: 'rider',
      distanceToDropM: 20,
    });
    expect(r.ok && r.value.effects).toEqual(['RELEASE_RIDER']);
  });
});

describe('mark ready / prep time', () => {
  it('allows mark ready while preparing, not after pickup or when already ready', () => {
    expect(canMarkReady({ status: 'ACCEPTED', foodReadyAt: null }).ok).toBe(true);
    expect(canMarkReady({ status: 'AT_PICKUP', foodReadyAt: null }).ok).toBe(true);
    expect(canMarkReady({ status: 'PICKED_UP', foodReadyAt: null }).ok).toBe(false);
    expect(canMarkReady({ status: 'PLACED', foodReadyAt: null }).ok).toBe(false);
    expect(canMarkReady({ status: 'ACCEPTED', foodReadyAt: READY }).ok).toBe(false);
  });

  it('prep time can only change before food is ready', () => {
    expect(canChangePrepTime({ status: 'DISPATCHING', foodReadyAt: null }).ok).toBe(true);
    expect(canChangePrepTime({ status: 'DISPATCHING', foodReadyAt: READY }).ok).toBe(false);
    expect(canChangePrepTime({ status: 'CANCELLED', foodReadyAt: null }).ok).toBe(false);
  });
});
