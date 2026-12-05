// SQL for demand forecasting (T32): zone history, stored forecasts, idle riders per zone.
import { many, type Queryable } from '../../db/pool.ts';

/** Orders per pickup zone per complete 15-min bucket in [from, to), zero-filled for every zone. */
export async function zoneHistory(db: Queryable, from: Date, to: Date) {
  return many<{ zone_id: string; bucket_start: Date; orders: number }>(
    db,
    `WITH buckets AS (
       SELECT generate_series(date_bin('15 minutes', $1::timestamptz, timestamptz '2000-01-01'),
                              $2::timestamptz - interval '15 minutes', interval '15 minutes') AS b
     ), counts AS (
       SELECT pickup_zone_id, date_bin('15 minutes', placed_at, timestamptz '2000-01-01') AS b, count(*)::int AS n
         FROM orders WHERE placed_at >= $1 AND placed_at < $2 GROUP BY 1, 2
     )
     SELECT z.id AS zone_id, buckets.b AS bucket_start, COALESCE(c.n, 0) AS orders
       FROM zones z CROSS JOIN buckets LEFT JOIN counts c ON c.pickup_zone_id = z.id AND c.b = buckets.b
      ORDER BY 2, 1`,
    [from, to],
  );
}

/** Idempotent per (zone, bucket, model version): a re-run overwrites its own earlier forecast (AC2). */
export async function storeForecasts(
  db: Queryable,
  rows: { zoneId: string; bucketStart: string; predicted: number }[],
  modelVersion: string,
  at: Date,
): Promise<void> {
  if (rows.length === 0) return;
  await db.query(
    `INSERT INTO demand_forecasts (zone_id, bucket_start, model_version, predicted_orders, created_at)
     SELECT * FROM unnest($1::uuid[], $2::timestamptz[], $3::text[], $4::real[], $5::timestamptz[])
     ON CONFLICT (zone_id, bucket_start, model_version)
     DO UPDATE SET predicted_orders = EXCLUDED.predicted_orders, created_at = EXCLUDED.created_at`,
    [
      rows.map((r) => r.zoneId),
      rows.map((r) => r.bucketStart),
      rows.map(() => modelVersion),
      rows.map((r) => r.predicted),
      rows.map(() => at),
    ],
  );
}

/** Newest forecast per zone and bucket for buckets starting in [from, to). */
export async function latestForecasts(db: Queryable, from: Date, to: Date) {
  return many<{
    zone_id: string;
    bucket_start: Date;
    predicted_orders: number;
    model_version: string;
    created_at: Date;
  }>(
    db,
    `SELECT DISTINCT ON (zone_id, bucket_start) zone_id, bucket_start, predicted_orders, model_version, created_at
       FROM demand_forecasts WHERE bucket_start >= $1 AND bucket_start < $2
      ORDER BY zone_id, bucket_start, created_at DESC`,
    [from, to],
  );
}

/** Zones with the number of IDLE on-shift riders whose last sampled position lies inside each zone. */
export async function zonesWithIdleRiders(db: Queryable) {
  return many<{ id: string; name: string; idle: number }>(
    db,
    `SELECT z.id, z.name, count(r.id)::int AS idle
       FROM zones z
       LEFT JOIN riders r ON r.live_status = 'IDLE' AND r.last_location IS NOT NULL AND ST_Covers(z.boundary, r.last_location)
      GROUP BY z.id, z.name ORDER BY z.name`,
  );
}
