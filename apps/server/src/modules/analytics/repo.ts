// Analytics SQL (T28). KPIs follow DISPATCH_ENGINE §13. Every query is bounded by a placement/decision time
// range so it uses the time indexes (migration 0004), and filters by pickup zone when asked.
import type { TimeseriesMetric } from '@de/shared';
import { many, one, type Queryable } from '../../db/pool.ts';

export interface Range {
  from: Date;
  to: Date;
  zoneId: string | null;
}

const num = (v: string | number | null | undefined) => (v == null ? null : Number(v));

/** Order KPIs: counts, delivery percentiles, late share, rider wait and food wait. */
export async function orderKpis(db: Queryable, r: Range) {
  const row = await one<Record<string, string | number | null>>(
    db,
    `SELECT count(*)::int AS orders,
            count(*) FILTER (WHERE status = 'DELIVERED')::int AS delivered,
            count(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM delivered_at - placed_at))
              FILTER (WHERE delivered_at IS NOT NULL) AS p50,
            percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM delivered_at - placed_at))
              FILTER (WHERE delivered_at IS NOT NULL) AS p90,
            100.0 * count(*) FILTER (WHERE delivered_at > promised_at)
              / NULLIF(count(*) FILTER (WHERE delivered_at IS NOT NULL AND promised_at IS NOT NULL), 0) AS late_pct,
            avg(GREATEST(0, EXTRACT(EPOCH FROM food_ready_at - at_pickup_at)))
              FILTER (WHERE at_pickup_at IS NOT NULL AND food_ready_at IS NOT NULL) AS rider_wait,
            avg(GREATEST(0, EXTRACT(EPOCH FROM picked_up_at - food_ready_at)))
              FILTER (WHERE picked_up_at IS NOT NULL AND food_ready_at IS NOT NULL) AS food_wait,
            count(*) FILTER (WHERE assigned_at IS NOT NULL)::int AS assigned
       FROM orders
      WHERE placed_at >= $1 AND placed_at < $2 AND ($3::uuid IS NULL OR pickup_zone_id = $3)`,
    [r.from, r.to, r.zoneId],
  );
  return {
    orders: Number(row?.['orders'] ?? 0),
    delivered: Number(row?.['delivered'] ?? 0),
    cancelled: Number(row?.['cancelled'] ?? 0),
    assigned: Number(row?.['assigned'] ?? 0),
    p50: num(row?.['p50']),
    p90: num(row?.['p90']),
    latePct: num(row?.['late_pct']),
    riderWait: num(row?.['rider_wait']),
    foodWait: num(row?.['food_wait']),
  };
}

/** Orders that hit UNASSIGNABLE at least once (from the outbox, so later recoveries still count). */
export async function unassignableCount(db: Queryable, r: Range): Promise<number> {
  const row = await one<{ n: number }>(
    db,
    `SELECT count(DISTINCT e.aggregate_id)::int AS n
       FROM order_events e JOIN orders o ON o.id = e.aggregate_id
      WHERE e.type = 'order.unassignable'
        AND o.placed_at >= $1 AND o.placed_at < $2 AND ($3::uuid IS NULL OR o.pickup_zone_id = $3)`,
    [r.from, r.to, r.zoneId],
  );
  return row?.n ?? 0;
}

export async function offerKpis(db: Queryable, r: Range) {
  const row = await one<{ sent: number; accepted: number }>(
    db,
    `SELECT count(*)::int AS sent, count(*) FILTER (WHERE f.status = 'ACCEPTED')::int AS accepted
       FROM offers f JOIN orders o ON o.id = f.order_id
      WHERE o.placed_at >= $1 AND o.placed_at < $2 AND ($3::uuid IS NULL OR o.pickup_zone_id = $3)`,
    [r.from, r.to, r.zoneId],
  );
  return { sent: row?.sent ?? 0, accepted: row?.accepted ?? 0 };
}

export async function dispatchLatency(db: Queryable, r: Range) {
  const row = await one<Record<string, number | null>>(
    db,
    `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY d.latency_ms) AS p50,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY d.latency_ms) AS p95,
            percentile_cont(0.99) WITHIN GROUP (ORDER BY d.latency_ms) AS p99
       FROM dispatch_decisions d JOIN orders o ON o.id = d.order_id
      WHERE d.decided_at >= $1 AND d.decided_at < $2 AND ($3::uuid IS NULL OR o.pickup_zone_id = $3)`,
    [r.from, r.to, r.zoneId],
  );
  return { p50: num(row?.['p50']), p95: num(row?.['p95']), p99: num(row?.['p99']) };
}

/**
 * Utilisation ≈ seconds riders spent assigned→delivered on orders in the window / shift seconds online inside
 * the window. Approximate: a batched pair counts its overlap twice. Not zone-filtered (riders cross zones).
 */
export async function utilisation(db: Queryable, r: Range): Promise<number | null> {
  const row = await one<{ busy: number | null; online: number | null }>(
    db,
    `SELECT (SELECT sum(EXTRACT(EPOCH FROM delivered_at - assigned_at)) FROM orders
              WHERE delivered_at IS NOT NULL AND assigned_at IS NOT NULL AND placed_at >= $1 AND placed_at < $2) AS busy,
            (SELECT sum(EXTRACT(EPOCH FROM LEAST(COALESCE(ended_at, $2), $2) - GREATEST(started_at, $1)))
               FROM rider_shifts WHERE started_at < $2 AND COALESCE(ended_at, $2) > $1) AS online`,
    [r.from, r.to],
  );
  const online = Number(row?.online ?? 0);
  return online > 0 ? (100 * Number(row?.busy ?? 0)) / online : null;
}

const BUCKET_SQL: Record<string, string> = { '5m': '5 minutes', '15m': '15 minutes', '1h': '1 hour' };

/** SQL per metric: `t` = bucket start, `value`. Placeholders: $1 from, $2 to, $3 zone, $4 bucket interval. */
const SERIES_SQL: Record<TimeseriesMetric, string> = {
  orders: `SELECT date_bin($4::interval, placed_at, $1) AS t, count(*)::float AS value FROM orders
            WHERE placed_at >= $1 AND placed_at < $2 AND ($3::uuid IS NULL OR pickup_zone_id = $3) GROUP BY 1`,
  delivered: `SELECT date_bin($4::interval, placed_at, $1) AS t, count(*) FILTER (WHERE status = 'DELIVERED')::float AS value
            FROM orders WHERE placed_at >= $1 AND placed_at < $2 AND ($3::uuid IS NULL OR pickup_zone_id = $3) GROUP BY 1`,
  late_pct: `SELECT date_bin($4::interval, placed_at, $1) AS t,
            100.0 * count(*) FILTER (WHERE delivered_at > promised_at)
              / NULLIF(count(*) FILTER (WHERE delivered_at IS NOT NULL AND promised_at IS NOT NULL), 0) AS value
            FROM orders WHERE placed_at >= $1 AND placed_at < $2 AND ($3::uuid IS NULL OR pickup_zone_id = $3) GROUP BY 1`,
  delivery_p50_sec: `SELECT date_bin($4::interval, placed_at, $1) AS t,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM delivered_at - placed_at)) AS value
            FROM orders WHERE delivered_at IS NOT NULL AND placed_at >= $1 AND placed_at < $2
              AND ($3::uuid IS NULL OR pickup_zone_id = $3) GROUP BY 1`,
  acceptance_pct: `SELECT date_bin($4::interval, f.sent_at, $1) AS t,
            100.0 * count(*) FILTER (WHERE f.status = 'ACCEPTED') / NULLIF(count(*), 0) AS value
            FROM offers f JOIN orders o ON o.id = f.order_id
            WHERE f.sent_at >= $1 AND f.sent_at < $2 AND ($3::uuid IS NULL OR o.pickup_zone_id = $3) GROUP BY 1`,
  dispatch_p95_ms: `SELECT date_bin($4::interval, d.decided_at, $1) AS t,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY d.latency_ms) AS value
            FROM dispatch_decisions d JOIN orders o ON o.id = d.order_id
            WHERE d.decided_at >= $1 AND d.decided_at < $2 AND ($3::uuid IS NULL OR o.pickup_zone_id = $3) GROUP BY 1`,
};

export async function series(db: Queryable, metric: TimeseriesMetric, bucket: string, r: Range) {
  const rows = await many<{ t: Date; value: number | null }>(db, SERIES_SQL[metric], [
    r.from,
    r.to,
    r.zoneId,
    BUCKET_SQL[bucket],
  ]);
  return rows.map((x) => ({ t: x.t, value: x.value == null ? null : Number(x.value) }));
}
