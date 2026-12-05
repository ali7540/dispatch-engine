// SQL for riders, shifts and location history.
import type { RiderAccountStatus, RiderLiveStatus } from '@de/shared';
import { one, type Queryable } from '../../db/pool.ts';
import { pointEwkt } from '../../lib/geo-sql.ts';

export interface RiderRow {
  id: string;
  accountStatus: RiderAccountStatus;
  liveStatus: RiderLiveStatus;
  maxBatch: number;
}

export async function findRider(db: Queryable, id: string): Promise<RiderRow | null> {
  const r = await one<{
    id: string;
    account_status: RiderAccountStatus;
    live_status: RiderLiveStatus;
    max_batch: number;
  }>(db, `SELECT id, account_status, live_status, max_batch FROM riders WHERE id = $1`, [id]);
  return r && { id: r.id, accountStatus: r.account_status, liveStatus: r.live_status, maxBatch: r.max_batch };
}

export async function openShift(db: Queryable, riderId: string): Promise<{ id: string; startedAt: Date } | null> {
  const r = await one<{ id: string; started_at: Date }>(
    db,
    `SELECT id, started_at FROM rider_shifts WHERE rider_id = $1 AND ended_at IS NULL`,
    [riderId],
  );
  return r && { id: r.id, startedAt: r.started_at };
}

export async function insertShift(tx: Queryable, s: { id: string; riderId: string; startedAt: Date }): Promise<void> {
  await tx.query(`INSERT INTO rider_shifts (id, rider_id, started_at) VALUES ($1, $2, $3)`, [
    s.id,
    s.riderId,
    s.startedAt,
  ]);
}

export async function closeShift(tx: Queryable, shiftId: string, endedAt: Date): Promise<void> {
  await tx.query(
    `UPDATE rider_shifts SET ended_at = $2, online_sec = EXTRACT(EPOCH FROM ($2 - started_at))::int WHERE id = $1 AND ended_at IS NULL`,
    [shiftId, endedAt],
  );
}

export async function setLiveStatus(db: Queryable, riderId: string, status: RiderLiveStatus): Promise<void> {
  await db.query(`UPDATE riders SET live_status = $2 WHERE id = $1`, [riderId, status]);
}

export async function activeOrderCount(db: Queryable, riderId: string): Promise<number> {
  const r = await one<{ n: number }>(
    db,
    `SELECT count(*)::int AS n FROM orders WHERE assigned_rider_id = $1 AND status IN ('ASSIGNED', 'AT_PICKUP', 'PICKED_UP')`,
    [riderId],
  );
  return r?.n ?? 0;
}

/** Sampled history row + last known location on the rider row (used by rebuild & ML features). */
export async function recordHistory(
  db: Queryable,
  h: { riderId: string; lat: number; lng: number; recordedAt: Date; speedMps: number | null; accuracyM: number },
): Promise<void> {
  const point = pointEwkt({ lat: h.lat, lng: h.lng });
  await db.query(
    `WITH ins AS (
       INSERT INTO rider_location_history (rider_id, location, recorded_at, speed_mps, accuracy_m) VALUES ($1, $2, $3, $4, $5)
     )
     UPDATE riders SET last_location = $2, last_ping_at = $3 WHERE id = $1`,
    [h.riderId, point, h.recordedAt, h.speedMps, h.accuracyM],
  );
}
