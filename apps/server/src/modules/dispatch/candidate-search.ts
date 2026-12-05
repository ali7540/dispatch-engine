// Finds nearby riders in Redis (GEOSEARCH with an expanding radius ladder, DISPATCH_ENGINE §4) and
// turns them into RiderCandidate objects for the pure domain functions.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { RiderLiveStatus } from '@de/shared';
import { MAX_CANDIDATES_PER_RADIUS, MIN_CANDIDATES, RADII_M } from '../../domain/dispatch/config.ts';
import { filterCandidates } from '../../domain/dispatch/candidates.ts';
import type { OrderToDispatch, RiderCandidate } from '../../domain/dispatch/types.ts';
import type { LatLng } from '../../domain/geo.ts';
import { keys } from '../../redis/keys.ts';
import { riderMeta } from './repo.ts';

/** Rider ids within `radiusM` of `center`, nearest first. */
export async function geoSearch(
  redis: Redis,
  center: LatLng,
  radiusM: number,
  count = MAX_CANDIDATES_PER_RADIUS,
): Promise<string[]> {
  return (await redis.call(
    'GEOSEARCH',
    keys.ridersGeo(),
    'FROMLONLAT',
    center.lng,
    center.lat,
    'BYRADIUS',
    radiusM,
    'm',
    'ASC',
    'COUNT',
    count,
  )) as string[];
}

/** Loads live hashes + Postgres meta for the given riders. Riders without live state are skipped. */
export async function loadCandidates(
  db: Pool,
  redis: Redis,
  riderIds: string[],
  nowMs: number,
): Promise<RiderCandidate[]> {
  if (riderIds.length === 0) return [];
  const pipe = redis.pipeline();
  for (const id of riderIds) pipe.hgetall(keys.rider(id));
  const [hashes, meta] = await Promise.all([pipe.exec(), riderMeta(db, riderIds)]);
  const out: RiderCandidate[] = [];
  riderIds.forEach((id, i) => {
    const h = (hashes?.[i]?.[1] ?? {}) as Record<string, string>;
    if (!h['status'] || !h['lat'] || !h['lng']) return;
    const lastPing = Number(h['last_ping_at'] ?? 0);
    const idleSince = Number(h['idle_since'] ?? nowMs);
    const m = meta.get(id);
    out.push({
      riderId: id,
      position: { lat: Number(h['lat']), lng: Number(h['lng']) },
      gpsAgeSec: Math.max(0, Math.round((nowMs - lastPing) / 1000)),
      status: h['status'] as RiderLiveStatus,
      activeOrders: Number(h['active_orders'] ?? 0),
      maxBatch: Number(h['max_batch'] ?? 2),
      hasPendingOffer: !!h['pending_offer_id'],
      suspended: m?.accountStatus === 'SUSPENDED' || !m,
      acceptanceRate7d: m?.acceptanceRate7d ?? null,
      idleMinutes: Math.max(0, Math.floor((nowMs - idleSince) / 60_000)),
      batchRemainingSec: null, // batching is enabled in T21
    });
  });
  return out;
}

/**
 * Radius ladder: stop at the first radius with ≥ MIN_CANDIDATES eligible riders,
 * otherwise use whatever the largest radius gave.
 */
export async function searchEligible(
  db: Pool,
  redis: Redis,
  order: OrderToDispatch,
  nowMs: number,
): Promise<{ eligible: RiderCandidate[]; radiusM: number; considered: number }> {
  let last = { eligible: [] as RiderCandidate[], radiusM: RADII_M[0] as number, considered: 0 };
  for (const radiusM of RADII_M) {
    const ids = await geoSearch(redis, order.pickup, radiusM);
    const all = await loadCandidates(db, redis, ids, nowMs);
    last = { eligible: filterCandidates(all, order), radiusM, considered: all.length };
    if (last.eligible.length >= MIN_CANDIDATES) break;
  }
  return last;
}
