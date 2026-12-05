// Finds nearby riders in Redis (GEOSEARCH with an expanding radius ladder, DISPATCH_ENGINE §4) and
// turns them into RiderCandidate objects for the pure domain functions.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { OrderStatus, RiderLiveStatus } from '@de/shared';
import { MAX_CANDIDATES_PER_RADIUS, MIN_CANDIDATES, RADII_M } from '../../domain/dispatch/config.ts';
import { batchRejection } from '../../domain/dispatch/batching.ts';
import { filterCandidates } from '../../domain/dispatch/candidates.ts';
import { heuristicEtaSec } from '../../domain/dispatch/estimates.ts';
import type { OrderToDispatch, RiderCandidate } from '../../domain/dispatch/types.ts';
import type { LatLng } from '../../domain/geo.ts';
import { many } from '../../db/pool.ts';
import { latLngSql } from '../../lib/geo-sql.ts';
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
  order?: OrderToDispatch,
): Promise<RiderCandidate[]> {
  if (riderIds.length === 0) return [];
  const pipe = redis.pipeline();
  for (const id of riderIds) pipe.hgetall(keys.rider(id));
  const [hashes, meta] = await Promise.all([pipe.exec(), riderMeta(db, riderIds)]);
  // Batching (T21): for BUSY riders with one active order, fetch that order to test compatibility.
  const busyIds = riderIds.filter((id, i) => {
    const h = (hashes?.[i]?.[1] ?? {}) as Record<string, string>;
    return order?.restaurantId && h['status'] === 'BUSY' && Number(h['active_orders'] ?? 0) === 1;
  });
  const active = order?.restaurantId ? await activeOrdersOf(db, busyIds) : new Map<string, ActiveOrderRow>();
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
      batchRemainingSec: null,
    });
    const cur = active.get(id);
    const c = out[out.length - 1]!;
    if (cur && order?.restaurantId) c.batchRemainingSec = batchRemainingSec(c, cur, order);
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
    const all = await loadCandidates(db, redis, ids, nowMs, order);
    last = { eligible: filterCandidates(all, order), radiusM, considered: all.length };
    if (last.eligible.length >= MIN_CANDIDATES) break;
  }
  return last;
}

// ---------- batching (T21, DISPATCH_ENGINE §7) ----------
interface ActiveOrderRow {
  riderId: string;
  restaurantId: string;
  status: OrderStatus;
  pickup: LatLng;
  drop: LatLng;
  readyAt: Date;
}

async function activeOrdersOf(db: Pool, riderIds: string[]): Promise<Map<string, ActiveOrderRow>> {
  if (riderIds.length === 0) return new Map();
  const rows = await many<{
    assigned_rider_id: string;
    restaurant_id: string;
    status: OrderStatus;
    pickup_lat: number;
    pickup_lng: number;
    drop_lat: number;
    drop_lng: number;
    ready_at: Date;
  }>(
    db,
    `SELECT o.assigned_rider_id, o.restaurant_id, o.status, ${latLngSql('o.pickup_location', 'pickup')}, ${latLngSql('o.drop_location', 'drop')},
            COALESCE(o.food_ready_at, o.ready_at_estimate, o.placed_at) AS ready_at
       FROM orders o
      WHERE o.assigned_rider_id = ANY($1::uuid[]) AND o.status IN ('ASSIGNED','AT_PICKUP','PICKED_UP')`,
    [riderIds],
  );
  const byRider = new Map<string, ActiveOrderRow[]>();
  for (const r of rows) {
    const list = byRider.get(r.assigned_rider_id) ?? [];
    list.push({
      riderId: r.assigned_rider_id,
      restaurantId: r.restaurant_id,
      status: r.status,
      pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
      drop: { lat: r.drop_lat, lng: r.drop_lng },
      readyAt: r.ready_at,
    });
    byRider.set(r.assigned_rider_id, list);
  }
  // Only riders with exactly one active order can batch; Redis and Postgres must agree.
  return new Map([...byRider].filter(([, l]) => l.length === 1).map(([id, l]) => [id, l[0]!]));
}

/** Seconds until the rider reaches the shared restaurant, or null if this order cannot be batched. */
function batchRemainingSec(rider: RiderCandidate, cur: ActiveOrderRow, order: OrderToDispatch): number | null {
  const rejection = batchRejection(
    [
      {
        restaurantId: cur.restaurantId,
        pickup: cur.pickup,
        drop: cur.drop,
        readyAt: cur.readyAt,
        pickedUp: cur.status === 'PICKED_UP',
      },
    ],
    { restaurantId: order.restaurantId!, pickup: order.pickup, drop: order.drop, readyAt: order.readyAt },
    rider.maxBatch,
  );
  if (rejection) return null;
  return cur.status === 'AT_PICKUP' ? 0 : heuristicEtaSec(rider.position, cur.pickup);
}
