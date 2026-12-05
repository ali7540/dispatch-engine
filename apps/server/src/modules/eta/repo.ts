// ETA predictions: written when a rider accepts, completed when they arrive at the restaurant (T31).
// They feed online accuracy monitoring and the ETA model's two live features (ML_PIPELINE §3, §6).
import { many, one, type Queryable } from '../../db/pool.ts';
import { DETOUR_FACTOR } from '../../domain/geo.ts';
import { uuidv7 } from '../../lib/ids.ts';

export async function recordPrediction(
  tx: Queryable,
  p: {
    orderId: string;
    riderId: string;
    predictedSec: number;
    baselineSec: number;
    distanceM: number;
    modelVersion: string;
    at: Date;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO eta_predictions (id, order_id, rider_id, leg, predicted_sec, model_version, distance_m, baseline_sec, created_at)
     VALUES ($1, $2, $3, 'PICKUP', $4, $5, $6, $7, $8)`,
    [
      uuidv7(p.at.getTime()),
      p.orderId,
      p.riderId,
      p.predictedSec,
      p.modelVersion,
      Math.round(p.distanceM),
      p.baselineSec,
      p.at,
    ],
  );
}

/** The rider reached the restaurant: actual = now − time of assignment (the row's created_at). */
export async function fillActual(tx: Queryable, orderId: string, riderId: string, at: Date): Promise<void> {
  await tx.query(
    `UPDATE eta_predictions SET actual_sec = GREATEST(1, round(EXTRACT(EPOCH FROM ($3 - created_at)))::int), arrived_at = $3
      WHERE order_id = $1 AND rider_id = $2 AND actual_sec IS NULL`,
    [orderId, riderId, at],
  );
}

/** Road metres per second over each rider's legs that finished in the 7 days before `now` (ratio of sums). */
export async function riderSpeeds7d(db: Queryable, riderIds: string[], now: Date): Promise<Map<string, number>> {
  if (riderIds.length === 0) return new Map();
  const rows = await many<{ rider_id: string; speed: number }>(
    db,
    `SELECT rider_id, sum(distance_m * $3::float8) / NULLIF(sum(actual_sec), 0) AS speed
       FROM eta_predictions
      WHERE rider_id = ANY($1::uuid[]) AND actual_sec IS NOT NULL AND distance_m IS NOT NULL
        AND arrived_at < $2 AND arrived_at >= $2 - interval '7 days'
      GROUP BY rider_id`,
    [riderIds, now, DETOUR_FACTOR],
  );
  return new Map(rows.filter((r) => r.speed != null).map((r) => [r.rider_id, Number(r.speed)]));
}

/** City-wide road metres per second over legs that finished in the hour before `now`; null if none. */
export async function citySpeed60m(db: Queryable, now: Date): Promise<number | null> {
  const r = await one<{ speed: number | null }>(
    db,
    `SELECT sum(distance_m * $2::float8) / NULLIF(sum(actual_sec), 0) AS speed
       FROM eta_predictions
      WHERE actual_sec IS NOT NULL AND distance_m IS NOT NULL AND arrived_at < $1 AND arrived_at >= $1 - interval '60 minutes'`,
    [now, DETOUR_FACTOR],
  );
  return r?.speed == null ? null : Number(r.speed);
}

/** Online accuracy per model version over [from, to) (ops analytics). */
export async function accuracy(db: Queryable, from: Date, to: Date) {
  return many<{ model_version: string; n: number; mae_sec: number; baseline_mae_sec: number }>(
    db,
    `SELECT model_version, count(*)::int AS n,
            round(avg(abs(predicted_sec - actual_sec))::numeric, 1)::float8 AS mae_sec,
            round(avg(abs(baseline_sec - actual_sec))::numeric, 1)::float8 AS baseline_mae_sec
       FROM eta_predictions
      WHERE actual_sec IS NOT NULL AND baseline_sec IS NOT NULL AND arrived_at >= $1 AND arrived_at < $2
      GROUP BY model_version ORDER BY model_version`,
    [from, to],
  );
}
