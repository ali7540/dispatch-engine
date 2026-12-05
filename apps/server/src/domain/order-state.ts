// Order state machine — the single place that decides which order transitions are allowed.
// Spec: docs/DISPATCH_ENGINE.md §2.1. Invariants: INV-3, INV-4, INV-7 (dispatch-safety.md).
//
// Usage (in a service):
//   const r = transitionOrder(order, 'accept', { actor: 'restaurant' });
//   if (!r.ok) throw invalidTransition(r.error);
//   UPDATE orders SET status = r.value.to ... WHERE id = $1 AND status = $current   (+ insert r.value.event)
import type { DomainEventType, OrderStatus } from '@de/shared';
import { err, ok, type Result } from './result.ts';

export type Actor = 'customer' | 'restaurant' | 'rider' | 'ops' | 'system';

export type OrderAction =
  | 'accept'
  | 'reject'
  | 'cancel'
  | 'startDispatch'
  | 'retryDispatch'
  | 'assign'
  | 'exhaust'
  | 'arrivedPickup'
  | 'pickedUp'
  | 'delivered'
  | 'riderLost'
  | 'reassign';

/** Side effects the service must perform after a successful transition (data, not code). */
export type OrderEffect = 'SCHEDULE_DISPATCH' | 'CANCEL_DISPATCH' | 'RELEASE_RIDER' | 'START_DISPATCH';

interface Rule {
  from: readonly OrderStatus[];
  to: OrderStatus;
  actors: readonly Actor[];
  event: DomainEventType;
  effects: readonly OrderEffect[];
}

/** Every allowed (from-state, action) pair. Anything not listed here is rejected. */
export const ORDER_RULES: Record<Exclude<OrderAction, 'cancel'>, Rule> = {
  accept: {
    from: ['PLACED'],
    to: 'ACCEPTED',
    actors: ['restaurant'],
    event: 'order.accepted',
    effects: ['SCHEDULE_DISPATCH'],
  },
  reject: { from: ['PLACED'], to: 'REJECTED', actors: ['restaurant'], event: 'order.rejected', effects: [] },
  startDispatch: {
    from: ['ACCEPTED'],
    to: 'DISPATCHING',
    actors: ['system'],
    event: 'order.dispatching',
    effects: ['START_DISPATCH'],
  },
  retryDispatch: {
    from: ['UNASSIGNABLE'],
    to: 'DISPATCHING',
    actors: ['system', 'ops'],
    event: 'order.dispatching',
    effects: ['START_DISPATCH'],
  },
  assign: { from: ['DISPATCHING'], to: 'ASSIGNED', actors: ['system'], event: 'order.assigned', effects: [] },
  exhaust: { from: ['DISPATCHING'], to: 'UNASSIGNABLE', actors: ['system'], event: 'order.unassignable', effects: [] },
  arrivedPickup: { from: ['ASSIGNED'], to: 'AT_PICKUP', actors: ['rider'], event: 'order.at_pickup', effects: [] },
  pickedUp: { from: ['AT_PICKUP'], to: 'PICKED_UP', actors: ['rider'], event: 'order.picked_up', effects: [] },
  delivered: {
    from: ['PICKED_UP'],
    to: 'DELIVERED',
    actors: ['rider'],
    event: 'order.delivered',
    effects: ['RELEASE_RIDER'],
  },
  riderLost: {
    from: ['ASSIGNED'],
    to: 'DISPATCHING',
    actors: ['system'],
    event: 'order.dispatching',
    effects: ['RELEASE_RIDER', 'START_DISPATCH'],
  },
  reassign: {
    from: ['ASSIGNED', 'AT_PICKUP'],
    to: 'DISPATCHING',
    actors: ['ops'],
    event: 'order.dispatching',
    effects: ['RELEASE_RIDER', 'START_DISPATCH'],
  },
};

/** Who may cancel from which state (DISPATCH_ENGINE §2.1). Cancel after PICKED_UP is not allowed in v1. */
export const CANCEL_RULES: Partial<Record<OrderStatus, readonly Actor[]>> = {
  PLACED: ['customer', 'ops'],
  ACCEPTED: ['restaurant', 'ops'],
  DISPATCHING: ['restaurant', 'ops'],
  UNASSIGNABLE: ['ops'],
  ASSIGNED: ['restaurant', 'ops'],
  AT_PICKUP: ['ops'],
};

/** Geofence radii in metres (DISPATCH_ENGINE §11). */
export const PICKUP_GEOFENCE_M = 150;
export const DROP_GEOFENCE_M = 200;

export interface OrderSnapshot {
  status: OrderStatus;
  foodReadyAt: Date | null;
}

export interface TransitionContext {
  actor: Actor;
  /** Rider's distance to the restaurant (from the last fresh ping). Required for arrivedPickup/pickedUp. */
  distanceToPickupM?: number;
  /** Rider's distance to the drop point. Required for delivered. */
  distanceToDropM?: number;
}

export type TransitionErrorReason =
  | 'NOT_ALLOWED_FROM_STATE'
  | 'ACTOR_NOT_ALLOWED'
  | 'FOOD_NOT_READY'
  | 'OUTSIDE_PICKUP_GEOFENCE'
  | 'OUTSIDE_DROP_GEOFENCE'
  | 'NO_FRESH_LOCATION';

export interface TransitionError {
  reason: TransitionErrorReason;
  from: OrderStatus;
  action: OrderAction;
  message: string;
  distanceM?: number;
}

export interface Transition {
  from: OrderStatus;
  to: OrderStatus;
  event: DomainEventType;
  effects: readonly OrderEffect[];
}

const fail = (
  order: OrderSnapshot,
  action: OrderAction,
  reason: TransitionErrorReason,
  message: string,
  distanceM?: number,
): Result<Transition, TransitionError> =>
  err({ reason, from: order.status, action, message, ...(distanceM !== undefined ? { distanceM } : {}) });

/** Decide whether `action` may happen to `order`. Pure: no I/O, no clock. */
export function transitionOrder(
  order: OrderSnapshot,
  action: OrderAction,
  ctx: TransitionContext,
): Result<Transition, TransitionError> {
  if (action === 'cancel') {
    const allowed = CANCEL_RULES[order.status];
    if (!allowed)
      return fail(order, action, 'NOT_ALLOWED_FROM_STATE', `Order cannot be cancelled when ${order.status}`);
    if (!allowed.includes(ctx.actor)) {
      return fail(order, action, 'ACTOR_NOT_ALLOWED', `A ${ctx.actor} cannot cancel an order that is ${order.status}`);
    }
    const effects: OrderEffect[] = ['CANCEL_DISPATCH'];
    if (order.status === 'ASSIGNED' || order.status === 'AT_PICKUP') effects.push('RELEASE_RIDER');
    return ok({ from: order.status, to: 'CANCELLED', event: 'order.cancelled', effects });
  }

  const rule = ORDER_RULES[action];
  if (!rule.from.includes(order.status)) {
    return fail(order, action, 'NOT_ALLOWED_FROM_STATE', `Cannot ${action} an order that is ${order.status}`);
  }
  if (!rule.actors.includes(ctx.actor)) {
    return fail(order, action, 'ACTOR_NOT_ALLOWED', `A ${ctx.actor} cannot ${action} an order`);
  }

  // Guards (INV-7): physical presence and food readiness.
  if (action === 'arrivedPickup' || action === 'pickedUp') {
    if (ctx.distanceToPickupM === undefined)
      return fail(order, action, 'NO_FRESH_LOCATION', 'No recent location for rider');
    if (ctx.distanceToPickupM > PICKUP_GEOFENCE_M) {
      return fail(
        order,
        action,
        'OUTSIDE_PICKUP_GEOFENCE',
        `Rider is ${Math.round(ctx.distanceToPickupM)} m from the restaurant (max ${PICKUP_GEOFENCE_M} m)`,
        Math.round(ctx.distanceToPickupM),
      );
    }
  }
  if (action === 'pickedUp' && order.foodReadyAt === null) {
    return fail(order, action, 'FOOD_NOT_READY', 'Order cannot be picked up before food is ready');
  }
  if (action === 'delivered') {
    if (ctx.distanceToDropM === undefined)
      return fail(order, action, 'NO_FRESH_LOCATION', 'No recent location for rider');
    if (ctx.distanceToDropM > DROP_GEOFENCE_M) {
      return fail(
        order,
        action,
        'OUTSIDE_DROP_GEOFENCE',
        `Rider is ${Math.round(ctx.distanceToDropM)} m from the drop point (max ${DROP_GEOFENCE_M} m)`,
        Math.round(ctx.distanceToDropM),
      );
    }
  }

  return ok({ from: order.status, to: rule.to, event: rule.event, effects: rule.effects });
}

/** Restaurant may mark food ready while the order is being prepared or waiting for/with a rider. */
export const MARK_READY_STATES: readonly OrderStatus[] = [
  'ACCEPTED',
  'DISPATCHING',
  'UNASSIGNABLE',
  'ASSIGNED',
  'AT_PICKUP',
];

export function canMarkReady(order: OrderSnapshot): Result<true, string> {
  if (!MARK_READY_STATES.includes(order.status)) return err(`Cannot mark ready when order is ${order.status}`);
  if (order.foodReadyAt !== null) return err('Food is already marked ready');
  return ok(true);
}

export function canChangePrepTime(order: OrderSnapshot): Result<true, string> {
  if (!MARK_READY_STATES.includes(order.status)) return err(`Cannot change prep time when order is ${order.status}`);
  if (order.foodReadyAt !== null) return err('Food is already ready');
  return ok(true);
}
