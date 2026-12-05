// get_order, list_offers_for_order, list_late_orders.
import { z } from 'zod';
import { many, one } from '../../../db/pool.ts';
import { MAX_ROWS, iso, minutesBetween, secondsBetween, tool } from './types.ts';

const Uuid = z.uuid();

interface OrderRow {
  id: string;
  status: string;
  restaurant_name: string;
  pickup_zone_id: string;
  pickup_zone_name: string;
  drop_zone_name: string;
  customer_first_name: string;
  assigned_rider_id: string | null;
  rider_first_name: string | null;
  note: string | null;
  placed_at: Date;
  accepted_at: Date | null;
  assigned_at: Date | null;
  at_pickup_at: Date | null;
  ready_at_estimate: Date | null;
  food_ready_at: Date | null;
  picked_up_at: Date | null;
  delivered_at: Date | null;
  cancelled_at: Date | null;
  promised_at: Date | null;
  dispatch_attempts: number;
  auto_retries: number;
  cancel_reason: string | null;
  ever_unassignable: boolean;
  unassignable_at: Date | null;
}

export const getOrder = tool({
  name: 'get_order',
  description:
    'One order: status, timestamps, restaurant, zones, assigned rider (id + first name), lateness and food wait. Returns found=false if the id does not exist.',
  args: z.strictObject({ orderId: Uuid }),
  async run(ctx, { orderId }) {
    const o = await one<OrderRow>(ctx.db, `SELECT * FROM copilot_orders WHERE id = $1`, [orderId]);
    if (!o) return { found: false, orderId, message: 'Order not found' };
    const lateSec =
      o.promised_at && (o.delivered_at ?? ctx.now) > o.promised_at
        ? secondsBetween(o.promised_at, o.delivered_at ?? ctx.now)
        : 0;
    return {
      found: true,
      orderId: o.id,
      status: o.status,
      restaurant: o.restaurant_name,
      pickupZone: o.pickup_zone_name,
      dropZone: o.drop_zone_name,
      customerFirstName: o.customer_first_name,
      rider: o.assigned_rider_id ? { id: o.assigned_rider_id, firstName: o.rider_first_name } : null,
      note: o.note,
      placedAt: iso(o.placed_at),
      acceptedAt: iso(o.accepted_at),
      assignedAt: iso(o.assigned_at),
      atPickupAt: iso(o.at_pickup_at),
      foodReadyAt: iso(o.food_ready_at),
      pickedUpAt: iso(o.picked_up_at),
      deliveredAt: iso(o.delivered_at),
      cancelledAt: iso(o.cancelled_at),
      promisedAt: iso(o.promised_at),
      late: (lateSec ?? 0) > 0,
      lateMinutes: lateSec ? Math.round(lateSec / 60) : 0,
      foodWaitMinutes: minutesBetween(o.food_ready_at, o.picked_up_at),
      riderWaitAtRestaurantSec:
        o.at_pickup_at && o.food_ready_at ? Math.max(0, secondsBetween(o.at_pickup_at, o.food_ready_at) ?? 0) : null,
      dispatchAttempts: o.dispatch_attempts,
      autoRetries: o.auto_retries,
      everUnassignable: o.ever_unassignable,
      unassignableSince: o.status === 'UNASSIGNABLE' ? iso(o.unassignable_at) : null,
      cancelReason: o.cancel_reason,
    };
  },
});

export const listOffersForOrder = tool({
  name: 'list_offers_for_order',
  description:
    'All offers sent for one order, oldest first: attempt, rider (id + first name), status, decline reason, response time.',
  args: z.strictObject({ orderId: Uuid }),
  async run(ctx, { orderId }) {
    const rows = await many<{
      attempt_no: number;
      rider_id: string;
      rider_first_name: string;
      status: string;
      decline_reason: string | null;
      sent_at: Date;
      responded_at: Date | null;
    }>(
      ctx.db,
      `SELECT attempt_no, rider_id, rider_first_name, status, decline_reason, sent_at, responded_at
         FROM copilot_offers WHERE order_id = $1 ORDER BY attempt_no, sent_at LIMIT $2`,
      [orderId, MAX_ROWS],
    );
    const countBy = (s: string) => rows.filter((r) => r.status === s).length;
    return {
      orderId,
      total: rows.length,
      accepted: countBy('ACCEPTED'),
      declined: countBy('DECLINED'),
      expired: countBy('EXPIRED'),
      cancelled: countBy('CANCELLED'),
      offers: rows.map((r) => ({
        attempt: r.attempt_no,
        riderId: r.rider_id,
        riderFirstName: r.rider_first_name,
        status: r.status,
        declineReason: r.decline_reason,
        sentAt: iso(r.sent_at),
        responseSec: r.responded_at ? secondsBetween(r.sent_at, r.responded_at) : null,
      })),
    };
  },
});

export const listLateOrders = tool({
  name: 'list_late_orders',
  description:
    'Orders that are late now or were delivered late within the last `sinceMinutes` (max 1440), optionally for one zone. At most 50, latest first.',
  args: z.strictObject({ zoneId: Uuid.optional(), sinceMinutes: z.number().int().min(1).max(1440) }),
  async run(ctx, { zoneId, sinceMinutes }) {
    const rows = await many<{
      id: string;
      status: string;
      restaurant_name: string;
      pickup_zone_name: string;
      late_sec: number;
    }>(
      ctx.db,
      `SELECT id, status, restaurant_name, pickup_zone_name,
              round(EXTRACT(EPOCH FROM COALESCE(delivered_at, $1::timestamptz) - promised_at))::int AS late_sec
         FROM copilot_orders
        WHERE promised_at IS NOT NULL AND ($2::uuid IS NULL OR pickup_zone_id = $2)
          AND ((delivered_at IS NOT NULL AND delivered_at > promised_at AND delivered_at >= $1::timestamptz - make_interval(mins => $3::int))
            OR (delivered_at IS NULL AND status NOT IN ('CANCELLED','REJECTED') AND promised_at < $1))
        ORDER BY COALESCE(delivered_at, $1) DESC LIMIT $4`,
      [ctx.now, zoneId ?? null, sinceMinutes, MAX_ROWS],
    );
    return {
      sinceMinutes,
      count: rows.length,
      orders: rows.map((r) => ({
        orderId: r.id,
        status: r.status,
        restaurant: r.restaurant_name,
        zone: r.pickup_zone_name,
        lateMinutes: Math.round(r.late_sec / 60),
      })),
    };
  },
});
