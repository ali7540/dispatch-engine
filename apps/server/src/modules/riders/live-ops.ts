// Atomic rider-state operations backed by Lua scripts (INV-2, ADR-0005), plus the Postgres → Redis
// repair used when the two stores disagree (Postgres wins, dispatch-safety.md).
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import { GPS_STALE_SEC } from '../../domain/dispatch/config.ts';
import { many } from '../../db/pool.ts';
import { evalScript, loadLua } from '../../redis/client.ts';
import { keys } from '../../redis/keys.ts';
import { setOffline } from './live-state.ts';

const RESERVE = loadLua('reserve-rider');
const RELEASE = loadLua('release-rider');
const CONFIRM = loadLua('confirm-rider');
const COMPLETE = loadLua('complete-task');

export type ReserveResult = 'OK' | 'NO_STATE' | 'OFFLINE' | 'PENDING_OFFER' | 'AT_CAPACITY' | 'STALE_GPS';

/** Reserve the rider for `offerId`. The reservation key lives offer TTL + 5 s (crashed worker can't block a rider). */
export async function reserveRider(
  redis: Redis,
  riderId: string,
  offerId: string,
  offerTtlSec: number,
  nowMs: number,
): Promise<ReserveResult> {
  const [ok, reason] = (await evalScript(
    redis,
    RESERVE,
    2,
    keys.rider(riderId),
    keys.riderReservation(riderId),
    offerId,
    (offerTtlSec + 5) * 1000,
    nowMs,
    GPS_STALE_SEC * 1000,
  )) as [number, ReserveResult];
  return ok === 1 ? 'OK' : reason;
}

/** Release only if the rider still holds `offerId`. Returns false if it was a no-op. */
export async function releaseRider(redis: Redis, riderId: string, offerId: string): Promise<boolean> {
  return (await evalScript(redis, RELEASE, 2, keys.rider(riderId), keys.riderReservation(riderId), offerId)) === 1;
}

/** Offer accepted → BUSY, active + 1. Returns new active count, or null if Redis disagreed (caller repairs). */
export async function confirmRider(redis: Redis, riderId: string, offerId: string): Promise<number | null> {
  const n = (await evalScript(
    redis,
    CONFIRM,
    2,
    keys.rider(riderId),
    keys.riderReservation(riderId),
    offerId,
  )) as number;
  return n < 0 ? null : n;
}

/** An active order ended for this rider. Returns the new active count. */
export async function completeTask(redis: Redis, riderId: string, nowMs: number): Promise<number> {
  return (await evalScript(redis, COMPLETE, 1, keys.rider(riderId), nowMs)) as number;
}

interface RiderTruth {
  id: string;
  on_shift: boolean;
  shift_id: string | null;
  max_batch: number;
  active_orders: number;
  pending_offer_id: string | null;
}

/**
 * Rebuild live state from Postgres for the given riders (or every rider with an open shift / live status).
 * Keeps position fields already in Redis. Returns how many riders were rewritten.
 */
export async function rebuildRiderState(db: Pool, redis: Redis, nowMs: number, riderIds?: string[]): Promise<number> {
  const rows = await many<RiderTruth>(
    db,
    `SELECT r.id,
            s.id IS NOT NULL AS on_shift,
            s.id AS shift_id,
            r.max_batch,
            (SELECT count(*)::int FROM orders o WHERE o.assigned_rider_id = r.id AND o.status IN ('ASSIGNED','AT_PICKUP','PICKED_UP')) AS active_orders,
            (SELECT f.id FROM offers f WHERE f.rider_id = r.id AND f.status = 'PENDING' AND f.expires_at > $2) AS pending_offer_id
       FROM riders r
       LEFT JOIN rider_shifts s ON s.rider_id = r.id AND s.ended_at IS NULL
      WHERE ($1::uuid[] IS NULL AND (s.id IS NOT NULL OR r.live_status <> 'OFFLINE')) OR r.id = ANY($1::uuid[])`,
    [riderIds ?? null, new Date(nowMs)],
  );
  for (const r of rows) {
    if (!r.on_shift) {
      await setOffline(redis, r.id);
      continue;
    }
    const status = r.pending_offer_id ? 'RESERVED' : r.active_orders > 0 ? 'BUSY' : 'IDLE';
    const m = redis.multi().hset(keys.rider(r.id), {
      status,
      shift_id: r.shift_id ?? '',
      max_batch: r.max_batch,
      active_orders: r.active_orders,
      pending_offer_id: r.pending_offer_id ?? '',
    });
    if (r.pending_offer_id) m.set(keys.riderReservation(r.id), r.pending_offer_id, 'PX', 25_000);
    else m.del(keys.riderReservation(r.id));
    await m.exec();
    await db.query(`UPDATE riders SET live_status = $2 WHERE id = $1`, [r.id, status]);
  }
  return rows.length;
}
