// Shared "apply a state-machine action inside a transaction" helper (INV-4), used by the order,
// dispatch and delivery modules: state machine check → conditional UPDATE → outbox event.
import type { OrderStatus } from '@de/shared';
import type { Queryable } from '../../db/pool.ts';
import { transitionOrder, type Actor, type OrderAction, type OrderEffect } from '../../domain/order-state.ts';
import { insertEvent } from '../../events/outbox.ts';
import { AppError } from '../../lib/errors.ts';
import { updateOrderIf, type OrderPatch } from './repo.ts';

export interface OrderState {
  id: string;
  status: OrderStatus;
  version: number;
  foodReadyAt: Date | null;
}

export interface ApplyOptions {
  actor: Actor;
  userId: string | null;
  requestId?: string | null;
  now: Date;
  patch?: OrderPatch;
  payload?: Record<string, unknown>;
  distanceToPickupM?: number;
  distanceToDropM?: number;
}

/** Throws INVALID_TRANSITION / GEOFENCE_VIOLATION; returns the new status, version and side effects. */
export async function applyOrderTransition(
  tx: Queryable,
  order: OrderState,
  action: OrderAction,
  o: ApplyOptions,
): Promise<{ to: OrderStatus; version: number; effects: readonly OrderEffect[] }> {
  const t = transitionOrder({ status: order.status, foodReadyAt: order.foodReadyAt }, action, {
    actor: o.actor,
    ...(o.distanceToPickupM !== undefined ? { distanceToPickupM: o.distanceToPickupM } : {}),
    ...(o.distanceToDropM !== undefined ? { distanceToDropM: o.distanceToDropM } : {}),
  });
  if (!t.ok) {
    const e = t.error;
    const geofence =
      e.reason === 'OUTSIDE_PICKUP_GEOFENCE' ||
      e.reason === 'OUTSIDE_DROP_GEOFENCE' ||
      e.reason === 'NO_FRESH_LOCATION';
    throw new AppError(geofence ? 'GEOFENCE_VIOLATION' : 'INVALID_TRANSITION', e.message, {
      from: e.from,
      action: e.action,
      reason: e.reason,
      ...(e.distanceM !== undefined ? { distanceM: e.distanceM } : {}),
    });
  }
  const version = await updateOrderIf(tx, order.id, order, { status: t.value.to, at: o.now }, o.patch);
  if (version === null) {
    throw new AppError('INVALID_TRANSITION', 'The order changed while processing; reload and try again', {
      action,
      reason: 'CONCURRENT_UPDATE',
    });
  }
  await insertEvent(tx, {
    aggregateType: 'order',
    aggregateId: order.id,
    type: t.value.event,
    payload: { from: order.status, to: t.value.to, version, ...o.payload },
    actorUserId: o.userId,
    requestId: o.requestId ?? null,
    at: o.now,
  });
  return { to: t.value.to, version, effects: t.value.effects };
}
