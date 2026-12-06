// SQL for the ops console (T27): order list with filters, zones, rider detail, audit log, names.
import type { OrderStatus, RiderLiveStatus } from '@de/shared';
import { many, one, type Queryable } from '../../db/pool.ts';

/** Late = promise passed and not delivered yet, or delivered after the promise. Same rule as DISPATCH_ENGINE §13. */
// COALESCE: `delivered_at > promised_at` is NULL while undelivered, and `false OR NULL` would be NULL.
const LATE_SQL = `COALESCE(o.promised_at IS NOT NULL AND (
    (o.delivered_at IS NULL AND o.status NOT IN ('CANCELLED','REJECTED') AND o.promised_at < $1)
    OR o.delivered_at > o.promised_at), false)`;

export interface OpsOrderRow {
  id: string;
  status: OrderStatus;
  restaurant_name: string;
  pickup_lat: number;
  pickup_lng: number;
  pickup_zone_id: string;
  drop_zone_id: string;
  total_paise: number;
  placed_at: Date;
  promised_at: Date | null;
  delivered_at: Date | null;
  rider_id: string | null;
  rider_name: string | null;
  late: boolean;
}

export async function listOrders(
  db: Queryable,
  f: {
    now: Date;
    status?: OrderStatus | undefined;
    zoneId?: string | undefined;
    late?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
    before?: { placedAt: string; id: string } | null;
    limit: number;
  },
): Promise<OpsOrderRow[]> {
  return many<OpsOrderRow>(
    db,
    `SELECT o.id, o.status, r.name AS restaurant_name,
            ST_Y(o.pickup_location::geometry) AS pickup_lat, ST_X(o.pickup_location::geometry) AS pickup_lng, o.pickup_zone_id, o.drop_zone_id,
            o.items_total_paise + o.delivery_fee_paise AS total_paise, o.placed_at, o.promised_at, o.delivered_at,
            o.assigned_rider_id AS rider_id, u.name AS rider_name, ${LATE_SQL} AS late
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN users u ON u.id = o.assigned_rider_id
      WHERE ($2::order_status IS NULL OR o.status = $2)
        AND ($3::uuid IS NULL OR o.pickup_zone_id = $3 OR o.drop_zone_id = $3)
        AND ($4::boolean IS NULL OR ${LATE_SQL} = $4)
        AND ($5::timestamptz IS NULL OR o.placed_at >= $5)
        AND ($6::timestamptz IS NULL OR o.placed_at < $6)
        AND ($7::timestamptz IS NULL OR (o.placed_at, o.id) < ($7::timestamptz, $8::uuid))
      ORDER BY o.placed_at DESC, o.id DESC
      LIMIT $9`,
    [
      f.now,
      f.status ?? null,
      f.zoneId ?? null,
      f.late ?? null,
      f.from ?? null,
      f.to ?? null,
      f.before?.placedAt ?? null,
      f.before?.id ?? null,
      f.limit,
    ],
  );
}

export async function isLate(db: Queryable, orderId: string, now: Date): Promise<boolean> {
  const r = await one<{ late: boolean }>(db, `SELECT ${LATE_SQL} AS late FROM orders o WHERE o.id = $2`, [
    now,
    orderId,
  ]);
  return r?.late ?? false;
}

/** Full names for a set of user ids (candidate riders in the decision table, offer recipients). Ops may see them. */
export async function userNames(db: Queryable, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await many<{ id: string; name: string }>(db, `SELECT id, name FROM users WHERE id = ANY($1::uuid[])`, [
    ids,
  ]);
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function listZones(
  db: Queryable,
): Promise<{ id: string; name: string; boundary: { type: 'Polygon'; coordinates: [number, number][][] } }[]> {
  return many(db, `SELECT id, name, ST_AsGeoJSON(boundary::geometry)::json AS boundary FROM zones ORDER BY name`);
}

export async function riderRow(db: Queryable, id: string) {
  return one<{
    id: string;
    name: string;
    vehicle: string;
    account_status: string;
    live_status: RiderLiveStatus;
    shift_started_at: Date | null;
  }>(
    db,
    `SELECT r.id, u.name, r.vehicle, r.account_status, r.live_status, s.started_at AS shift_started_at
       FROM riders r JOIN users u ON u.id = r.id
       LEFT JOIN rider_shifts s ON s.rider_id = r.id AND s.ended_at IS NULL
      WHERE r.id = $1`,
    [id],
  );
}

export async function recentOffersForRider(db: Queryable, riderId: string, limit = 10) {
  return many<{
    id: string;
    order_id: string;
    rider_id: string;
    attempt_no: number;
    status: string;
    is_batch: boolean;
    payout_paise: number;
    sent_at: Date;
    expires_at: Date;
    responded_at: Date | null;
    decline_reason: string | null;
  }>(
    db,
    `SELECT id, order_id, rider_id, attempt_no, status, is_batch, payout_paise, sent_at, expires_at, responded_at, decline_reason
       FROM offers WHERE rider_id = $1 ORDER BY sent_at DESC LIMIT $2`,
    [riderId, limit],
  );
}

export async function listAudit(db: Queryable, before: { createdAt: string; id: string } | null, limit: number) {
  return many<{
    id: string;
    actor_user_id: string | null;
    actor_name: string | null;
    action: string;
    target_type: string;
    target_id: string | null;
    reason: string | null;
    details: Record<string, unknown>;
    created_at: Date;
  }>(
    db,
    `SELECT a.id, a.actor_user_id, u.name AS actor_name, a.action, a.target_type, a.target_id, a.reason, a.details, a.created_at
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
      WHERE ($1::timestamptz IS NULL OR (a.created_at, a.id) < ($1::timestamptz, $2::uuid))
      ORDER BY a.created_at DESC, a.id DESC LIMIT $3`,
    [before?.createdAt ?? null, before?.id ?? null, limit],
  );
}

/** Marks the rider suspended and offline and ends an open shift; null if already suspended (or unknown). */
export async function suspendRider(
  tx: Queryable,
  riderId: string,
  now: Date,
): Promise<{ shift_id: string | null } | null> {
  const row = await one<{ id: string }>(
    tx,
    `UPDATE riders SET account_status = 'SUSPENDED', live_status = 'OFFLINE'
      WHERE id = $1 AND account_status <> 'SUSPENDED' RETURNING id`,
    [riderId],
  );
  if (!row) return null;
  const shift = await one<{ id: string }>(
    tx,
    `UPDATE rider_shifts SET ended_at = $2 WHERE rider_id = $1 AND ended_at IS NULL RETURNING id`,
    [riderId, now],
  );
  return { shift_id: shift?.id ?? null };
}

/** Zone counters for GET /ops/zones/:id/stats; rider zone = the zone containing their last sampled position. */
export async function zoneStats(db: Queryable, zoneId: string, now: Date, windowMin: number) {
  return one<{
    online: number;
    idle: number;
    active: number;
    avg_eta: number | null;
    late: number;
  }>(
    db,
    `WITH z AS (SELECT id, boundary FROM zones WHERE id = $1),
          zr AS (SELECT r.live_status FROM riders r, z
                  WHERE r.last_location IS NOT NULL AND ST_Covers(z.boundary, r.last_location)
                    AND EXISTS (SELECT 1 FROM rider_shifts s WHERE s.rider_id = r.id AND s.ended_at IS NULL))
     SELECT (SELECT count(*)::int FROM zr) AS online,
            (SELECT count(*)::int FROM zr WHERE live_status = 'IDLE') AS idle,
            (SELECT count(*)::int FROM orders o WHERE o.pickup_zone_id = $1
                AND o.status IN ('ACCEPTED','DISPATCHING','UNASSIGNABLE','ASSIGNED','AT_PICKUP','PICKED_UP')) AS active,
            (SELECT avg(p.predicted_sec) FROM eta_predictions p JOIN orders o ON o.id = p.order_id
              WHERE o.pickup_zone_id = $1
                AND p.created_at >= $2::timestamptz - make_interval(mins => $3::int) AND p.created_at < $2::timestamptz) AS avg_eta,
            (SELECT count(*)::int FROM orders o WHERE o.pickup_zone_id = $1 AND (
                (o.delivered_at > o.promised_at
                  AND o.delivered_at >= $2::timestamptz - make_interval(mins => $3::int) AND o.delivered_at < $2::timestamptz)
                OR (o.status IN ('ACCEPTED','DISPATCHING','UNASSIGNABLE','ASSIGNED','AT_PICKUP','PICKED_UP')
                  AND o.promised_at < $2::timestamptz))) AS late
       FROM z`,
    [zoneId, now, windowMin],
  );
}
