// get_zone_stats, get_rider_summary, get_demand_forecast, get_kpis.
import { z } from 'zod';
import { many, one } from '../../../db/pool.ts';
import { iso, istDayStart, tool } from './types.ts';

const WINDOW_MIN = { '15m': 15, '1h': 60, '24h': 1440 } as const;
/** Same rule as /ops/demand/forecast: an idle rider covers ~2 orders per hour. */
const ORDERS_PER_RIDER_HOUR = 2;

export const getZoneStats = tool({
  name: 'get_zone_stats',
  description:
    'Per zone (or one zone): online and idle riders now, active orders now, average predicted pickup ETA and late % of deliveries in the window (15m, 1h or 24h).',
  args: z.strictObject({ zoneId: z.uuid().optional(), window: z.enum(['15m', '1h', '24h']) }),
  async run(ctx, { zoneId, window }) {
    const rows = await many<{
      id: string;
      name: string;
      online: number;
      idle: number;
      active: number;
      avg_eta: number | null;
      delivered: number;
      late: number;
    }>(
      ctx.db,
      `SELECT z.id, z.name,
              (SELECT count(*)::int FROM copilot_riders r WHERE r.zone_id = z.id AND r.on_shift) AS online,
              (SELECT count(*)::int FROM copilot_riders r WHERE r.zone_id = z.id AND r.on_shift AND r.live_status = 'IDLE') AS idle,
              (SELECT count(*)::int FROM copilot_orders o WHERE o.pickup_zone_id = z.id
                  AND o.status IN ('ACCEPTED','DISPATCHING','UNASSIGNABLE','ASSIGNED','AT_PICKUP','PICKED_UP')) AS active,
              (SELECT avg(p.predicted_sec) FROM copilot_pickup_etas p WHERE p.zone_id = z.id
                  AND p.created_at >= $1::timestamptz - make_interval(mins => $2::int) AND p.created_at < $1::timestamptz) AS avg_eta,
              (SELECT count(*)::int FROM copilot_orders o WHERE o.pickup_zone_id = z.id
                  AND o.delivered_at >= $1::timestamptz - make_interval(mins => $2::int) AND o.delivered_at < $1::timestamptz) AS delivered,
              (SELECT count(*)::int FROM copilot_orders o WHERE o.pickup_zone_id = z.id AND o.delivered_at > o.promised_at
                  AND o.delivered_at >= $1::timestamptz - make_interval(mins => $2::int) AND o.delivered_at < $1::timestamptz) AS late
         FROM copilot_zones z WHERE $3::uuid IS NULL OR z.id = $3 ORDER BY z.name`,
      [ctx.now, WINDOW_MIN[window], zoneId ?? null],
    );
    return {
      window,
      windowEnd: iso(ctx.now),
      zones: rows.map((r) => ({
        zoneId: r.id,
        zone: r.name,
        onlineRiders: r.online,
        idleRiders: r.idle,
        activeOrders: r.active,
        avgPickupEtaSec: r.avg_eta === null ? null : Math.round(r.avg_eta),
        deliveredInWindow: r.delivered,
        latePct: r.delivered ? Math.round((1000 * r.late) / r.delivered) / 10 : null,
      })),
    };
  },
});

export const getRiderSummary = tool({
  name: 'get_rider_summary',
  description:
    "One rider: first name, live status, GPS age in seconds, and today's (IST) offers, accepts, expiries, declines, deliveries and acceptance rate.",
  args: z.strictObject({ riderId: z.uuid() }),
  async run(ctx, { riderId }) {
    const r = await one<{
      first_name: string;
      live_status: string;
      account_status: string;
      last_ping_at: Date | null;
      on_shift: boolean;
    }>(
      ctx.db,
      `SELECT first_name, live_status, account_status, last_ping_at, on_shift FROM copilot_riders WHERE id = $1`,
      [riderId],
    );
    if (!r) return { found: false, riderId, message: 'Rider not found' };
    const since = istDayStart(ctx.now);
    const c = (await one<{ offers: number; accepted: number; expired: number; declined: number; deliveries: number }>(
      ctx.db,
      `SELECT (SELECT count(*)::int FROM copilot_offers WHERE rider_id = $1 AND sent_at >= $2 AND sent_at < $3) AS offers,
              (SELECT count(*)::int FROM copilot_offers WHERE rider_id = $1 AND sent_at >= $2 AND sent_at < $3 AND status = 'ACCEPTED') AS accepted,
              (SELECT count(*)::int FROM copilot_offers WHERE rider_id = $1 AND sent_at >= $2 AND sent_at < $3 AND status = 'EXPIRED') AS expired,
              (SELECT count(*)::int FROM copilot_offers WHERE rider_id = $1 AND sent_at >= $2 AND sent_at < $3 AND status = 'DECLINED') AS declined,
              (SELECT count(*)::int FROM copilot_orders WHERE assigned_rider_id = $1 AND delivered_at >= $2 AND delivered_at < $3) AS deliveries`,
      [riderId, since, ctx.now],
    ))!;
    return {
      found: true,
      riderId,
      firstName: r.first_name,
      status: r.on_shift ? r.live_status : 'OFFLINE',
      accountStatus: r.account_status,
      gpsAgeSec: r.last_ping_at ? Math.max(0, Math.round((ctx.now.getTime() - r.last_ping_at.getTime()) / 1000)) : null,
      today: {
        since: iso(since),
        offers: c.offers,
        accepted: c.accepted,
        expired: c.expired,
        declined: c.declined,
        deliveries: c.deliveries,
        acceptanceRate: c.offers ? Math.round((100 * c.accepted) / c.offers) / 100 : null,
      },
    };
  },
});

export const getDemandForecast = tool({
  name: 'get_demand_forecast',
  description:
    'Forecast orders per zone for the next 60 minutes vs idle riders there now, with a display-only suggestion when a zone is short of riders.',
  args: z.strictObject({ zoneId: z.uuid().optional() }),
  async run(ctx, { zoneId }) {
    const rows = await many<{
      zone_id: string;
      zone_name: string;
      predicted: number;
      model_version: string;
      generated_at: Date;
      idle: number;
    }>(
      ctx.db,
      `WITH latest AS (
         SELECT DISTINCT ON (zone_id, bucket_start) zone_id, zone_name, bucket_start, predicted_orders, model_version, created_at
           FROM copilot_demand_forecast
          WHERE bucket_start >= date_bin('15 minutes', $1::timestamptz, timestamptz '2000-01-01')
            AND bucket_start < date_bin('15 minutes', $1::timestamptz, timestamptz '2000-01-01') + interval '60 minutes'
          ORDER BY zone_id, bucket_start, created_at DESC)
       SELECT l.zone_id, l.zone_name, sum(l.predicted_orders)::float8 AS predicted, max(l.model_version) AS model_version,
              max(l.created_at) AS generated_at,
              (SELECT count(*)::int FROM copilot_riders r WHERE r.zone_id = l.zone_id AND r.on_shift AND r.live_status = 'IDLE') AS idle
         FROM latest l WHERE $2::uuid IS NULL OR l.zone_id = $2
        GROUP BY l.zone_id, l.zone_name ORDER BY predicted DESC`,
      [ctx.now, zoneId ?? null],
    );
    if (rows.length === 0) return { found: false, message: 'No forecast available for the next hour' };
    return {
      found: true,
      horizonMinutes: 60,
      modelVersion: rows[0]!.model_version,
      generatedAt: iso(rows[0]!.generated_at),
      zones: rows.map((r) => {
        const predicted = Math.round(r.predicted * 10) / 10;
        const short = predicted > r.idle * ORDERS_PER_RIDER_HOUR;
        return {
          zoneId: r.zone_id,
          zone: r.zone_name,
          predictedOrders: predicted,
          idleRiders: r.idle,
          suggestion: short
            ? `Move riders to ${r.zone_name}: ${predicted} orders forecast vs ${r.idle} idle riders`
            : null,
        };
      }),
    };
  },
});

export const getKpis = tool({
  name: 'get_kpis',
  description:
    'KPIs for orders placed in [from, to) (at most 7 days), optionally one zone: delivered, p50/p90 delivery minutes, late %, offer acceptance rate, average rider wait and food wait seconds, unassignable count.',
  args: z
    .strictObject({
      from: z.iso.datetime({ offset: true }),
      to: z.iso.datetime({ offset: true }),
      zoneId: z.uuid().optional(),
    })
    .refine((a) => Date.parse(a.to) > Date.parse(a.from), '`to` must be after `from`')
    .refine((a) => Date.parse(a.to) - Date.parse(a.from) <= 7 * 86_400_000, 'The time range can be at most 7 days'),
  async run(ctx, { from, to, zoneId }) {
    const k = (await one<{
      delivered: number;
      p50: number | null;
      p90: number | null;
      late: number;
      with_promise: number;
      rider_wait: number | null;
      food_wait: number | null;
      unassignable: number;
      offers: number;
      accepted: number;
    }>(
      ctx.db,
      `WITH o AS (SELECT * FROM copilot_orders WHERE placed_at >= $1 AND placed_at < $2 AND ($3::uuid IS NULL OR pickup_zone_id = $3))
       SELECT count(*) FILTER (WHERE delivered_at IS NOT NULL)::int AS delivered,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM delivered_at - placed_at)) FILTER (WHERE delivered_at IS NOT NULL) AS p50,
              percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM delivered_at - placed_at)) FILTER (WHERE delivered_at IS NOT NULL) AS p90,
              count(*) FILTER (WHERE delivered_at > promised_at)::int AS late,
              count(*) FILTER (WHERE delivered_at IS NOT NULL AND promised_at IS NOT NULL)::int AS with_promise,
              avg(GREATEST(0, EXTRACT(EPOCH FROM food_ready_at - at_pickup_at))) FILTER (WHERE at_pickup_at IS NOT NULL AND food_ready_at IS NOT NULL) AS rider_wait,
              avg(GREATEST(0, EXTRACT(EPOCH FROM picked_up_at - food_ready_at))) FILTER (WHERE picked_up_at IS NOT NULL AND food_ready_at IS NOT NULL) AS food_wait,
              count(*) FILTER (WHERE ever_unassignable)::int AS unassignable,
              (SELECT count(*)::int FROM copilot_offers f WHERE f.order_id IN (SELECT id FROM o)) AS offers,
              (SELECT count(*)::int FROM copilot_offers f WHERE f.order_id IN (SELECT id FROM o) AND f.status = 'ACCEPTED') AS accepted
         FROM o`,
      [from, to, zoneId ?? null],
    ))!;
    return {
      from,
      to,
      zoneId: zoneId ?? null,
      delivered: k.delivered,
      deliveryP50Minutes: k.p50 === null ? null : Math.round(k.p50 / 60),
      deliveryP90Minutes: k.p90 === null ? null : Math.round(k.p90 / 60),
      latePct: k.with_promise ? Math.round((1000 * k.late) / k.with_promise) / 10 : null,
      offerAcceptanceRate: k.offers ? Math.round((100 * k.accepted) / k.offers) / 100 : null,
      avgRiderWaitSec: k.rider_wait === null ? null : Math.round(k.rider_wait),
      avgFoodWaitSec: k.food_wait === null ? null : Math.round(k.food_wait),
      unassignableOrders: k.unassignable,
    };
  },
});
