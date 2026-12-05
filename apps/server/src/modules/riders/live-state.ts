// Live rider state in Redis (source of truth for position/availability; Postgres mirrors status).
// Hash de:rider:{id} fields: status, lat, lng, last_ping_at (ms), accuracy_m, speed_mps,
// active_orders, pending_offer_id, shift_id, max_batch, idle_since. GEO set de:geo:riders holds positions.
import type { Redis } from 'ioredis';
import type { RiderLiveStatus } from '@de/shared';
import { LOCATION_STREAM_MAXLEN, RIDER_HASH_TTL_SEC, keys } from '../../redis/keys.ts';

export interface RiderLive {
  status: RiderLiveStatus;
  lat: number | null;
  lng: number | null;
  lastPingAt: number | null; // epoch ms of the ping's recordedAt
  accuracyM: number | null;
  activeOrders: number;
  pendingOfferId: string | null;
  shiftId: string | null;
  maxBatch: number;
  idleSince: number | null; // epoch ms when the rider last became free (fairness)
}

const num = (v: string | undefined) => (v === undefined || v === '' ? null : Number(v));

export async function getRiderLive(redis: Redis, riderId: string): Promise<RiderLive | null> {
  const h = await redis.hgetall(keys.rider(riderId));
  if (!h['status']) return null;
  return {
    status: h['status'] as RiderLiveStatus,
    lat: num(h['lat']),
    lng: num(h['lng']),
    lastPingAt: num(h['last_ping_at']),
    accuracyM: num(h['accuracy_m']),
    activeOrders: Number(h['active_orders'] ?? 0),
    pendingOfferId: h['pending_offer_id'] || null,
    shiftId: h['shift_id'] || null,
    maxBatch: Number(h['max_batch'] ?? 2),
    idleSince: num(h['idle_since']),
  };
}

export async function setOnShift(
  redis: Redis,
  riderId: string,
  shiftId: string,
  maxBatch: number,
  nowMs: number,
  // Orders the rider still carries from before (Postgres count). A rider swept offline with food in
  // the bag keeps that order, so the new shift must count it or INV-2 breaks (ERRORS.md E012).
  activeOrders = 0,
): Promise<void> {
  await redis
    .multi()
    // A new shift starts with no position: the previous shift's GPS is stale (INV-6) and its old
    // last_ping_at made the sweeper end the new shift within seconds (ERRORS.md E009).
    .hdel(keys.rider(riderId), 'lat', 'lng', 'last_ping_at', 'accuracy_m', 'speed_mps')
    .hset(keys.rider(riderId), {
      status: activeOrders > 0 ? 'BUSY' : 'IDLE',
      shift_id: shiftId,
      active_orders: activeOrders,
      pending_offer_id: '',
      max_batch: maxBatch,
      idle_since: nowMs,
    })
    .expire(keys.rider(riderId), RIDER_HASH_TTL_SEC)
    .exec();
}

/** Remove the rider from the map and mark OFFLINE (keeps the hash for debugging until TTL). */
export async function setOffline(redis: Redis, riderId: string): Promise<void> {
  await redis
    .multi()
    .zrem(keys.ridersGeo(), riderId)
    .hset(keys.rider(riderId), { status: 'OFFLINE', shift_id: '', pending_offer_id: '' })
    .exec();
}

export interface AcceptedPing {
  lat: number;
  lng: number;
  accuracyM: number;
  speedMps?: number | undefined;
  recordedAtMs: number;
}

/**
 * Store an accepted ping atomically (MULTI): position in GEO set, details in hash, and an entry on
 * the location stream for downstream consumers (history sampler, customer tracking, ops map).
 */
export async function writePing(redis: Redis, riderId: string, p: AcceptedPing): Promise<void> {
  const res = await redis
    .multi()
    .geoadd(keys.ridersGeo(), p.lng, p.lat, riderId)
    .hset(keys.rider(riderId), {
      lat: p.lat,
      lng: p.lng,
      last_ping_at: p.recordedAtMs,
      accuracy_m: p.accuracyM,
      speed_mps: p.speedMps ?? '',
    })
    .expire(keys.rider(riderId), RIDER_HASH_TTL_SEC)
    .xadd(
      keys.stream('locations'),
      'MAXLEN',
      '~',
      LOCATION_STREAM_MAXLEN,
      '*',
      'riderId',
      riderId,
      'lat',
      String(p.lat),
      'lng',
      String(p.lng),
      'accuracyM',
      String(p.accuracyM),
      'speedMps',
      String(p.speedMps ?? ''),
      'recordedAt',
      String(p.recordedAtMs),
    )
    .exec();
  const failed = res?.find(([e]) => e);
  if (failed) throw failed[0];
}
