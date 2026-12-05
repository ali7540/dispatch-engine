// SQL for orders and order items.
import type { DispatchStrategy, OrderStatus } from '@de/shared';
import type { LatLng } from '../../domain/geo.ts';
import { many, one, type Queryable } from '../../db/pool.ts';
import { latLngSql, pointEwkt } from '../../lib/geo-sql.ts';

export interface OrderItemRow {
  menuItemId: string;
  name: string;
  unitPricePaise: number;
  quantity: number;
}

export interface OrderRow {
  id: string;
  status: OrderStatus;
  version: number;
  customerId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantOwnerId: string;
  pickup: LatLng;
  pickupZoneId: string;
  drop: LatLng;
  dropZoneId: string;
  dropAddress: string;
  note: string | null;
  itemsTotalPaise: number;
  deliveryFeePaise: number;
  riderPayoutPaise: number;
  prepSec: number | null;
  readyAtEstimate: Date | null;
  foodReadyAt: Date | null;
  dispatchAt: Date | null;
  promisedAt: Date | null;
  assignedRiderId: string | null;
  assignedRiderName: string | null;
  placedAt: Date;
  acceptedAt: Date | null;
  assignedAt: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  items: OrderItemRow[];
}

const SELECT = `
  SELECT o.id, o.status, o.version, o.customer_id, o.restaurant_id, r.name AS restaurant_name, r.owner_user_id,
         ${latLngSql('o.pickup_location', 'pickup')}, o.pickup_zone_id, ${latLngSql('o.drop_location', 'drop')},
         o.drop_zone_id, o.drop_address_text, o.note, o.items_total_paise, o.delivery_fee_paise, o.rider_payout_paise,
         o.prep_sec, o.ready_at_estimate, o.food_ready_at, o.dispatch_at, o.promised_at, o.assigned_rider_id,
         ru.name AS rider_name, o.placed_at, o.accepted_at, o.assigned_at, o.picked_up_at, o.delivered_at,
         o.cancelled_at, o.cancel_reason,
         COALESCE((SELECT json_agg(json_build_object('menuItemId', i.menu_item_id, 'name', i.name_snapshot,
                   'unitPricePaise', i.unit_price_paise, 'quantity', i.quantity) ORDER BY i.id)
                   FROM order_items i WHERE i.order_id = o.id), '[]') AS items
    FROM orders o
    JOIN restaurants r ON r.id = o.restaurant_id
    LEFT JOIN users ru ON ru.id = o.assigned_rider_id`;

type Raw = {
  id: string;
  status: OrderStatus;
  version: number;
  customer_id: string;
  restaurant_id: string;
  restaurant_name: string;
  owner_user_id: string;
  pickup_lat: number;
  pickup_lng: number;
  pickup_zone_id: string;
  drop_lat: number;
  drop_lng: number;
  drop_zone_id: string;
  drop_address_text: string;
  note: string | null;
  items_total_paise: number;
  delivery_fee_paise: number;
  rider_payout_paise: number;
  prep_sec: number | null;
  ready_at_estimate: Date | null;
  food_ready_at: Date | null;
  dispatch_at: Date | null;
  promised_at: Date | null;
  assigned_rider_id: string | null;
  rider_name: string | null;
  placed_at: Date;
  accepted_at: Date | null;
  assigned_at: Date | null;
  picked_up_at: Date | null;
  delivered_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  items: OrderItemRow[];
};

const map = (r: Raw): OrderRow => ({
  id: r.id,
  status: r.status,
  version: r.version,
  customerId: r.customer_id,
  restaurantId: r.restaurant_id,
  restaurantName: r.restaurant_name,
  restaurantOwnerId: r.owner_user_id,
  pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
  pickupZoneId: r.pickup_zone_id,
  drop: { lat: r.drop_lat, lng: r.drop_lng },
  dropZoneId: r.drop_zone_id,
  dropAddress: r.drop_address_text,
  note: r.note,
  itemsTotalPaise: r.items_total_paise,
  deliveryFeePaise: r.delivery_fee_paise,
  riderPayoutPaise: r.rider_payout_paise,
  prepSec: r.prep_sec,
  readyAtEstimate: r.ready_at_estimate,
  foodReadyAt: r.food_ready_at,
  dispatchAt: r.dispatch_at,
  promisedAt: r.promised_at,
  assignedRiderId: r.assigned_rider_id,
  assignedRiderName: r.rider_name,
  placedAt: r.placed_at,
  acceptedAt: r.accepted_at,
  assignedAt: r.assigned_at,
  pickedUpAt: r.picked_up_at,
  deliveredAt: r.delivered_at,
  cancelledAt: r.cancelled_at,
  cancelReason: r.cancel_reason,
  items: r.items,
});

export async function findOrder(db: Queryable, id: string): Promise<OrderRow | null> {
  const r = await one<Raw>(db, `${SELECT} WHERE o.id = $1`, [id]);
  return r && map(r);
}

export async function listByCustomer(
  db: Queryable,
  customerId: string,
  limit: number,
  before?: { placedAt: string; id: string },
) {
  const rows = await many<Raw>(
    db,
    `${SELECT} WHERE o.customer_id = $1 AND ($2::timestamptz IS NULL OR (o.placed_at, o.id) < ($2::timestamptz, $3::uuid))
      ORDER BY o.placed_at DESC, o.id DESC LIMIT $4`,
    [customerId, before?.placedAt ?? null, before?.id ?? null, limit],
  );
  return rows.map(map);
}

export async function listByRestaurant(
  db: Queryable,
  restaurantId: string,
  status: OrderStatus | undefined,
  limit: number,
  before?: { placedAt: string; id: string },
) {
  const rows = await many<Raw>(
    db,
    `${SELECT} WHERE o.restaurant_id = $1 AND ($2::order_status IS NULL OR o.status = $2)
        AND ($3::timestamptz IS NULL OR (o.placed_at, o.id) < ($3::timestamptz, $4::uuid))
      ORDER BY o.placed_at DESC, o.id DESC LIMIT $5`,
    [restaurantId, status ?? null, before?.placedAt ?? null, before?.id ?? null, limit],
  );
  return rows.map(map);
}

export interface NewOrder {
  id: string;
  customerId: string;
  restaurantId: string;
  pickup: LatLng;
  pickupZoneId: string;
  drop: LatLng;
  dropZoneId: string;
  dropAddress: string;
  note: string | null;
  itemsTotalPaise: number;
  deliveryFeePaise: number;
  riderPayoutPaise: number;
  placedAt: Date;
  items: (OrderItemRow & { id: string })[];
}

export async function insertOrder(tx: Queryable, o: NewOrder): Promise<void> {
  await tx.query(
    `INSERT INTO orders (id, customer_id, restaurant_id, status, items_total_paise, delivery_fee_paise, rider_payout_paise,
       pickup_location, pickup_zone_id, drop_location, drop_zone_id, drop_address_text, note, placed_at, updated_at)
     VALUES ($1, $2, $3, 'PLACED', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)`,
    [
      o.id,
      o.customerId,
      o.restaurantId,
      o.itemsTotalPaise,
      o.deliveryFeePaise,
      o.riderPayoutPaise,
      pointEwkt(o.pickup),
      o.pickupZoneId,
      pointEwkt(o.drop),
      o.dropZoneId,
      o.dropAddress,
      o.note,
      o.placedAt,
    ],
  );
  for (const i of o.items) {
    await tx.query(
      `INSERT INTO order_items (id, order_id, menu_item_id, name_snapshot, unit_price_paise, quantity) VALUES ($1, $2, $3, $4, $5, $6)`,
      [i.id, o.id, i.menuItemId, i.name, i.unitPricePaise, i.quantity],
    );
  }
}

/** Columns a transition may set (allow-list keeps the dynamic UPDATE safe). */
const UPDATABLE = {
  prepSec: 'prep_sec',
  readyAtEstimate: 'ready_at_estimate',
  foodReadyAt: 'food_ready_at',
  dispatchAt: 'dispatch_at',
  promisedAt: 'promised_at',
  acceptedAt: 'accepted_at',
  dispatchingAt: 'dispatching_at',
  cancelledAt: 'cancelled_at',
  cancelReason: 'cancel_reason',
  assignedRiderId: 'assigned_rider_id',
  assignedAt: 'assigned_at',
  atPickupAt: 'at_pickup_at',
  pickedUpAt: 'picked_up_at',
  deliveredAt: 'delivered_at',
  riderPayoutPaise: 'rider_payout_paise',
  dispatchAttempts: 'dispatch_attempts',
  autoRetries: 'auto_retries',
} as const;
export type OrderPatch = Partial<Record<keyof typeof UPDATABLE, unknown>>;

/**
 * Conditional update (optimistic concurrency, INV-4): succeeds only if the order is still in
 * `expectedStatus` at `expectedVersion`. Returns the new version, or null if someone else changed it first.
 */
export async function updateOrderIf(
  tx: Queryable,
  id: string,
  expected: { status: OrderStatus; version: number },
  next: { status: OrderStatus; at: Date },
  patch: OrderPatch = {},
): Promise<number | null> {
  const sets = ['status = $4', 'version = version + 1', 'updated_at = $5'];
  const params: unknown[] = [id, expected.status, expected.version, next.status, next.at];
  for (const [k, v] of Object.entries(patch)) {
    const col = UPDATABLE[k as keyof typeof UPDATABLE];
    if (!col) throw new Error(`updateOrderIf: column ${k} is not updatable`);
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  }
  const r = await one<{ version: number }>(
    tx,
    `UPDATE orders SET ${sets.join(', ')} WHERE id = $1 AND status = $2 AND version = $3 RETURNING version`,
    params,
  );
  return r?.version ?? null;
}

/** Latest dispatch strategy from dispatch_config (default SMART until ops changes it). */
export async function currentStrategy(db: Queryable): Promise<DispatchStrategy> {
  const r = await one<{ strategy: DispatchStrategy }>(
    db,
    `SELECT strategy FROM dispatch_config ORDER BY version DESC LIMIT 1`,
  );
  return r?.strategy ?? 'SMART';
}
