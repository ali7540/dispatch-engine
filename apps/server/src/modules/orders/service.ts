// Order use-cases: place, view, and the restaurant/customer lifecycle actions.
// Pattern for every state change (INV-4):
//   1. load order + check the caller may touch it (ownership → 404 if not)
//   2. ask the pure state machine (domain/order-state.ts) whether the action is allowed
//   3. in ONE transaction: conditional UPDATE (status + version must still match) + outbox event
//   4. after commit: run side effects (e.g. schedule dispatch)
import type { CreateOrderRequest, OrderStatus, Role } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { withTx } from '../../db/pool.ts';
import { computeDispatchAt, computePromisedAt, readyAtEstimate } from '../../domain/dispatch-timing.ts';
import { istHourOf, speedFor } from '../../domain/dispatch/estimates.ts';
import { inBBox, type LatLng } from '../../domain/geo.ts';

import {
  canChangePrepTime,
  canMarkReady,
  transitionOrder,
  type Actor,
  type OrderAction,
  type TransitionError,
} from '../../domain/order-state.ts';
import { deliveryFeePaise, itemsTotalPaise, riderPayoutPaise, roadKm } from '../../domain/pricing.ts';
import { insertEvent } from '../../events/outbox.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { decodeCursor, encodeCursor } from '../../lib/http.ts';
import { uuidv7 } from '../../lib/ids.ts';
import * as restaurants from '../restaurants/repo.ts';
import type { AuthUser } from '../auth/middleware.ts';
import * as repo from './repo.ts';

const promiseFor = (readyAt: Date, pickup: LatLng, drop: LatLng) =>
  computePromisedAt(readyAt, pickup, drop, speedFor(istHourOf(readyAt)));

export const invalidTransition = (
  e: TransitionError | { from: OrderStatus; action: string; reason: string; message: string },
) =>
  new AppError('INVALID_TRANSITION', e.message, {
    from: e.from,
    action: e.action,
    reason: e.reason,
    ...('distanceM' in e && e.distanceM !== undefined ? { distanceM: e.distanceM } : {}),
  });

const concurrentChange = (action: string) =>
  new AppError('INVALID_TRANSITION', 'The order changed while processing your request; reload and try again', {
    action,
    reason: 'CONCURRENT_UPDATE',
  });

/** Can this user see this order at all? (Not visible ⇒ 404, never 403 — don't leak existence.) */
export function canView(o: repo.OrderRow, user: AuthUser): boolean {
  switch (user.role) {
    case 'ops':
      return true;
    case 'customer':
      return o.customerId === user.id;
    case 'restaurant':
      return o.restaurantOwnerId === user.id;
    case 'rider':
      return o.assignedRiderId === user.id;
  }
}

export function createOrderService(deps: AppDeps) {
  const { db, clock, settings, dispatchScheduler, logger } = deps;
  const log = logger.child({ module: 'orders' });

  async function load(id: string, user: AuthUser): Promise<repo.OrderRow> {
    const o = await repo.findOrder(db, id);
    if (!o || !canView(o, user)) throw notFound('Order');
    return o;
  }

  /** Generic "apply a state-machine action and persist it with an event". Returns the updated order. */
  async function applyAction(
    order: repo.OrderRow,
    action: OrderAction,
    actor: Actor,
    opts: {
      userId: string | null;
      requestId: string | null;
      patch?: repo.OrderPatch;
      payload?: Record<string, unknown>;
    },
  ): Promise<repo.OrderRow> {
    const t = transitionOrder({ status: order.status, foodReadyAt: order.foodReadyAt }, action, { actor });
    if (!t.ok) throw invalidTransition(t.error);
    const now = clock.now();
    await withTx(db, async (tx) => {
      const v = await repo.updateOrderIf(tx, order.id, order, { status: t.value.to, at: now }, opts.patch);
      if (v === null) throw concurrentChange(action);
      await insertEvent(tx, {
        aggregateType: 'order',
        aggregateId: order.id,
        type: t.value.event,
        payload: { from: order.status, to: t.value.to, version: v, ...opts.payload },
        actorUserId: opts.userId,
        requestId: opts.requestId,
        at: now,
      });
    });
    const updated = (await repo.findOrder(db, order.id))!;
    // Side effects after commit (DispatchScheduler is idempotent by order version).
    for (const effect of t.value.effects) {
      if (effect === 'SCHEDULE_DISPATCH' && updated.dispatchAt) {
        await dispatchScheduler.schedule({
          orderId: updated.id,
          version: updated.version,
          dispatchAt: updated.dispatchAt,
        });
      }
      if (effect === 'CANCEL_DISPATCH') {
        const release = t.value.effects.includes('RELEASE_RIDER') ? order.assignedRiderId : null;
        await dispatchScheduler.cancel(updated.id, release);
      }
      // RELEASE_RIDER is handled together with CANCEL_DISPATCH above (cancel) or by the delivery module.
    }
    log.info({ orderId: order.id, action, from: order.status, to: t.value.to }, 'order transition');
    return updated;
  }

  function actorFor(user: AuthUser): Actor {
    return user.role as Role;
  }

  return {
    load,

    async place(customerId: string, input: CreateOrderRequest, requestId: string | null): Promise<repo.OrderRow> {
      const restaurant = await restaurants.findById(db, input.restaurantId);
      if (!restaurant) throw notFound('Restaurant');
      if (!restaurant.isOpen) throw new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed right now`);

      // Merge duplicate lines, then load items that belong to THIS restaurant.
      const qty = new Map<string, number>();
      for (const i of input.items) qty.set(i.menuItemId, (qty.get(i.menuItemId) ?? 0) + i.quantity);
      const menu = await restaurants.findMenuItems(db, restaurant.id, [...qty.keys()]);
      const unavailable = [...qty.keys()].filter((id) => !menu.find((m) => m.id === id && m.isAvailable));
      if (unavailable.length)
        throw new AppError('ITEM_UNAVAILABLE', 'Some items are unavailable', { itemIds: unavailable });
      if ([...qty.values()].some((q) => q > 20)) throw new AppError('VALIDATION_ERROR', 'Max 20 of one item');

      if (!inBBox(input.drop, settings.cityBbox))
        throw new AppError('OUT_OF_SERVICE_AREA', 'Drop location is outside the service area');
      const dropZoneId = await restaurants.zoneAt(db, input.drop);
      if (!dropZoneId) throw new AppError('OUT_OF_SERVICE_AREA', 'Drop location is outside the service area');

      const now = clock.now();
      const items = menu.map((m) => ({
        id: uuidv7(now.getTime()),
        menuItemId: m.id,
        name: m.name,
        unitPricePaise: m.pricePaise,
        quantity: qty.get(m.id)!,
      }));
      const id = uuidv7(now.getTime());
      await withTx(db, async (tx) => {
        await repo.insertOrder(tx, {
          id,
          customerId,
          restaurantId: restaurant.id,
          pickup: restaurant.location,
          pickupZoneId: restaurant.zoneId,
          drop: input.drop,
          dropZoneId,
          dropAddress: input.dropAddress,
          note: input.note ?? null,
          itemsTotalPaise: itemsTotalPaise(items),
          deliveryFeePaise: deliveryFeePaise(restaurant.location, input.drop),
          // Estimate (drop leg only); the real payout is fixed when an offer is made (Phase 2).
          riderPayoutPaise: riderPayoutPaise(0, roadKm(restaurant.location, input.drop)),
          placedAt: now,
          items,
        });
        await insertEvent(tx, {
          aggregateType: 'order',
          aggregateId: id,
          type: 'order.placed',
          payload: { restaurantId: restaurant.id, pickupZoneId: restaurant.zoneId },
          actorUserId: customerId,
          requestId,
          at: now,
        });
      });
      return (await repo.findOrder(db, id))!;
    },

    async listMine(
      user: AuthUser,
      q: { limit: number; cursor?: string | undefined; status?: OrderStatus | undefined },
    ) {
      const before = decodeCursor<{ placedAt: string; id: string }>(q.cursor) ?? undefined;
      let rows: repo.OrderRow[];
      if (user.role === 'restaurant') {
        const r = await restaurants.findByOwner(db, user.id);
        if (!r) throw notFound('Restaurant');
        rows = await repo.listByRestaurant(db, r.id, q.status, q.limit + 1, before);
      } else {
        rows = await repo.listByCustomer(db, user.id, q.limit + 1, before);
      }
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      return {
        items: page,
        nextCursor:
          rows.length > q.limit && last ? encodeCursor({ placedAt: last.placedAt.toISOString(), id: last.id }) : null,
      };
    },

    async accept(user: AuthUser, id: string, prepSec: number, requestId: string | null) {
      const order = await load(id, user);
      const now = clock.now();
      const strategy = await repo.currentStrategy(db);
      const readyAt = readyAtEstimate(now, prepSec);
      return applyAction(order, 'accept', actorFor(user), {
        userId: user.id,
        requestId,
        patch: {
          prepSec,
          acceptedAt: now,
          readyAtEstimate: readyAt,
          dispatchAt: computeDispatchAt({ now, acceptedAt: now, prepSec, strategy }),
          promisedAt: promiseFor(readyAt, order.pickup, order.drop),
        },
        payload: { prepSec, strategy },
      });
    },

    async reject(user: AuthUser, id: string, reason: string, note: string | undefined, requestId: string | null) {
      const order = await load(id, user);
      return applyAction(order, 'reject', actorFor(user), {
        userId: user.id,
        requestId,
        patch: { cancelReason: note ? `${reason}: ${note}` : reason },
        payload: { reason },
      });
    },

    async cancel(user: AuthUser, id: string, reason: string, requestId: string | null) {
      const order = await load(id, user);
      return applyAction(order, 'cancel', actorFor(user), {
        userId: user.id,
        requestId,
        patch: { cancelledAt: clock.now(), cancelReason: reason },
        payload: { reason, by: user.role },
      });
    },

    /** Changing prep time moves ready_at and (if not yet dispatching) the dispatch time. */
    async changePrepTime(user: AuthUser, id: string, prepSec: number, requestId: string | null) {
      const order = await load(id, user);
      if (user.role !== 'restaurant') throw new AppError('FORBIDDEN', 'Only the restaurant can change prep time');
      const ok = canChangePrepTime(order);
      if (!ok.ok)
        throw invalidTransition({
          from: order.status,
          action: 'changePrepTime',
          reason: 'NOT_ALLOWED_FROM_STATE',
          message: ok.error,
        });
      const now = clock.now();
      const readyAt = readyAtEstimate(order.acceptedAt!, prepSec);
      const patch: repo.OrderPatch = {
        prepSec,
        readyAtEstimate: readyAt,
        promisedAt: promiseFor(readyAt, order.pickup, order.drop),
      };
      if (order.status === 'ACCEPTED') {
        patch.dispatchAt = computeDispatchAt({
          now,
          acceptedAt: order.acceptedAt!,
          prepSec,
          strategy: await repo.currentStrategy(db),
        });
      }
      await withTx(db, async (tx) => {
        const v = await repo.updateOrderIf(tx, order.id, order, { status: order.status, at: now }, patch);
        if (v === null) throw concurrentChange('changePrepTime');
        await insertEvent(tx, {
          aggregateType: 'order',
          aggregateId: order.id,
          type: 'order.prep_time_changed',
          payload: { prepSec, version: v },
          actorUserId: user.id,
          requestId,
          at: now,
        });
      });
      const updated = (await repo.findOrder(db, order.id))!;
      if (updated.status === 'ACCEPTED' && updated.dispatchAt) {
        await dispatchScheduler.schedule({
          orderId: updated.id,
          version: updated.version,
          dispatchAt: updated.dispatchAt,
        });
      }
      return updated;
    },

    async markReady(user: AuthUser, id: string, requestId: string | null) {
      const order = await load(id, user);
      if (user.role !== 'restaurant') throw new AppError('FORBIDDEN', 'Only the restaurant can mark food ready');
      const ok = canMarkReady(order);
      if (!ok.ok)
        throw invalidTransition({
          from: order.status,
          action: 'markReady',
          reason: 'NOT_ALLOWED_FROM_STATE',
          message: ok.error,
        });
      const now = clock.now();
      await withTx(db, async (tx) => {
        const v = await repo.updateOrderIf(
          tx,
          order.id,
          order,
          { status: order.status, at: now },
          { foodReadyAt: now },
        );
        if (v === null) throw concurrentChange('markReady');
        await insertEvent(tx, {
          aggregateType: 'order',
          aggregateId: order.id,
          type: 'order.food_ready',
          payload: { version: v },
          actorUserId: user.id,
          requestId,
          at: now,
        });
      });
      return (await repo.findOrder(db, order.id))!;
    },
  };
}

export type OrderService = ReturnType<typeof createOrderService>;
