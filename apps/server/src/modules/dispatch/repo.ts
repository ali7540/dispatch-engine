// SQL for the dispatch engine: config, decisions, offers, alerts, and the order fields dispatch needs.
import type { DispatchStrategy, OfferStatus, OrderStatus, RiderAccountStatus } from '@de/shared';
import type { LatLng } from '../../domain/geo.ts';
import { DEFAULT_WEIGHTS, type Weights } from '../../domain/dispatch/config.ts';
import type { CandidateRecord } from '../../domain/dispatch/explain.ts';
import { many, one, type Queryable } from '../../db/pool.ts';
import { latLngSql } from '../../lib/geo-sql.ts';
import { uuidv7 } from '../../lib/ids.ts';

// ---------- config ----------
export interface DispatchConfig {
  version: number;
  strategy: DispatchStrategy;
  weights: Weights;
}

export async function getConfig(db: Queryable): Promise<DispatchConfig> {
  const r = await one<{ version: number; strategy: DispatchStrategy; weights: Partial<Weights> }>(
    db,
    `SELECT version, strategy, weights FROM dispatch_config ORDER BY version DESC LIMIT 1`,
  );
  if (!r) return { version: 0, strategy: 'SMART', weights: { ...DEFAULT_WEIGHTS } };
  return { version: r.version, strategy: r.strategy, weights: { ...DEFAULT_WEIGHTS, ...r.weights } };
}

// ---------- orders (dispatch view) ----------
export interface DispatchOrder {
  id: string;
  restaurantId: string;
  pickupZoneId: string;
  status: OrderStatus;
  version: number;
  foodReadyAt: Date | null;
  pickup: LatLng;
  drop: LatLng;
  readyAt: Date;
  dispatchAttempts: number;
  autoRetries: number;
  excludedRiderIds: string[];
  assignedRiderId: string | null;
  restaurantName: string;
  dropZoneName: string;
}

type RawOrder = {
  id: string;
  restaurant_id: string;
  pickup_zone_id: string;
  status: OrderStatus;
  version: number;
  food_ready_at: Date | null;
  pickup_lat: number;
  pickup_lng: number;
  drop_lat: number;
  drop_lng: number;
  ready_at: Date;
  dispatch_attempts: number;
  auto_retries: number;
  excluded_rider_ids: string[];
  assigned_rider_id: string | null;
  restaurant_name: string;
  drop_zone_name: string;
};

export async function findDispatchOrder(db: Queryable, id: string): Promise<DispatchOrder | null> {
  const r = await one<RawOrder>(
    db,
    `SELECT o.id, o.restaurant_id, o.pickup_zone_id, o.status, o.version, o.food_ready_at, ${latLngSql('o.pickup_location', 'pickup')}, ${latLngSql('o.drop_location', 'drop')},
            COALESCE(o.food_ready_at, o.ready_at_estimate, o.placed_at) AS ready_at, o.dispatch_attempts, o.auto_retries,
            o.excluded_rider_ids, o.assigned_rider_id, r.name AS restaurant_name, z.name AS drop_zone_name
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id JOIN zones z ON z.id = o.drop_zone_id
      WHERE o.id = $1`,
    [id],
  );
  return (
    r && {
      id: r.id,
      restaurantId: r.restaurant_id,
      pickupZoneId: r.pickup_zone_id,
      status: r.status,
      version: r.version,
      foodReadyAt: r.food_ready_at,
      pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
      drop: { lat: r.drop_lat, lng: r.drop_lng },
      readyAt: r.ready_at,
      dispatchAttempts: r.dispatch_attempts,
      autoRetries: r.auto_retries,
      excludedRiderIds: r.excluded_rider_ids,
      assignedRiderId: r.assigned_rider_id,
      restaurantName: r.restaurant_name,
      dropZoneName: r.drop_zone_name,
    }
  );
}

/** Adds a rider to the order's exclusion list (declined / expired / lost). */
export async function excludeRider(tx: Queryable, orderId: string, riderId: string): Promise<void> {
  await tx.query(
    `UPDATE orders SET excluded_rider_ids = array_append(excluded_rider_ids, $2::uuid)
      WHERE id = $1 AND NOT ($2::uuid = ANY(excluded_rider_ids))`,
    [orderId, riderId],
  );
}

/** Increments dispatch_attempts and returns the new attempt number. */
export async function bumpAttempts(tx: Queryable, orderId: string): Promise<number> {
  const r = await one<{ n: number }>(
    tx,
    `UPDATE orders SET dispatch_attempts = dispatch_attempts + 1 WHERE id = $1 RETURNING dispatch_attempts AS n`,
    [orderId],
  );
  return r!.n;
}

// ---------- riders (meta for candidates) ----------
export async function riderMeta(
  db: Queryable,
  ids: string[],
): Promise<Map<string, { accountStatus: RiderAccountStatus; acceptanceRate7d: number | null }>> {
  if (ids.length === 0) return new Map();
  const rows = await many<{ id: string; account_status: RiderAccountStatus; acceptance_rate_7d: number | null }>(
    db,
    `SELECT id, account_status, acceptance_rate_7d FROM riders WHERE id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, { accountStatus: r.account_status, acceptanceRate7d: r.acceptance_rate_7d }]));
}

// ---------- decisions ----------
export interface NewDecision {
  orderId: string;
  attemptNo: number;
  strategy: DispatchStrategy;
  configVersion: number;
  decidedAt: Date;
  latencyMs: number;
  radiusM: number;
  candidatesConsidered: number;
  chosenRiderId: string | null;
  outcome: 'OFFERED' | 'NO_CANDIDATES' | 'RESERVATION_FAILED';
  weights: Weights;
  modelVersions: Record<string, string>;
  candidates: CandidateRecord[];
}

export async function insertDecision(tx: Queryable, d: NewDecision): Promise<string> {
  const id = uuidv7(d.decidedAt.getTime());
  await tx.query(
    `INSERT INTO dispatch_decisions (id, order_id, attempt_no, strategy, config_version, decided_at, latency_ms, radius_m,
       candidates_considered, chosen_rider_id, outcome, weights, model_versions, candidates)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      id,
      d.orderId,
      d.attemptNo,
      d.strategy,
      d.configVersion,
      d.decidedAt,
      d.latencyMs,
      d.radiusM,
      d.candidatesConsidered,
      d.chosenRiderId,
      d.outcome,
      JSON.stringify(d.weights),
      JSON.stringify(d.modelVersions),
      JSON.stringify(d.candidates),
    ],
  );
  return id;
}

export interface DecisionRow extends Omit<NewDecision, 'candidates'> {
  id: string;
  candidates: CandidateRecord[];
}

export async function decisionsForOrder(db: Queryable, orderId: string): Promise<DecisionRow[]> {
  const rows = await many<{
    id: string;
    order_id: string;
    attempt_no: number;
    strategy: DispatchStrategy;
    config_version: number;
    decided_at: Date;
    latency_ms: number;
    radius_m: number;
    candidates_considered: number;
    chosen_rider_id: string | null;
    outcome: NewDecision['outcome'];
    weights: Weights;
    model_versions: Record<string, string>;
    candidates: CandidateRecord[];
  }>(db, `SELECT * FROM dispatch_decisions WHERE order_id = $1 ORDER BY attempt_no, decided_at`, [orderId]);
  return rows.map((r) => ({
    id: r.id,
    orderId: r.order_id,
    attemptNo: r.attempt_no,
    strategy: r.strategy,
    configVersion: r.config_version,
    decidedAt: r.decided_at,
    latencyMs: r.latency_ms,
    radiusM: r.radius_m,
    candidatesConsidered: r.candidates_considered,
    chosenRiderId: r.chosen_rider_id,
    outcome: r.outcome,
    weights: r.weights,
    modelVersions: r.model_versions,
    candidates: r.candidates,
  }));
}

// ---------- offers ----------
export interface OfferRow {
  id: string;
  orderId: string;
  riderId: string;
  decisionId: string | null;
  attemptNo: number;
  status: OfferStatus;
  isBatch: boolean;
  payoutPaise: number;
  sentAt: Date;
  expiresAt: Date;
  respondedAt: Date | null;
  declineReason: string | null;
}

type RawOffer = {
  id: string;
  order_id: string;
  rider_id: string;
  decision_id: string | null;
  attempt_no: number;
  status: OfferStatus;
  is_batch: boolean;
  payout_paise: number;
  sent_at: Date;
  expires_at: Date;
  responded_at: Date | null;
  decline_reason: string | null;
};
const mapOffer = (r: RawOffer): OfferRow => ({
  id: r.id,
  orderId: r.order_id,
  riderId: r.rider_id,
  decisionId: r.decision_id,
  attemptNo: r.attempt_no,
  status: r.status,
  isBatch: r.is_batch,
  payoutPaise: r.payout_paise,
  sentAt: r.sent_at,
  expiresAt: r.expires_at,
  respondedAt: r.responded_at,
  declineReason: r.decline_reason,
});
const OFFER_COLS = `id, order_id, rider_id, decision_id, attempt_no, status, is_batch, payout_paise, sent_at, expires_at, responded_at, decline_reason`;

export async function insertOffer(
  tx: Queryable,
  o: Omit<OfferRow, 'status' | 'respondedAt' | 'declineReason'>,
): Promise<void> {
  await tx.query(
    `INSERT INTO offers (id, order_id, rider_id, decision_id, attempt_no, status, is_batch, payout_paise, sent_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'PENDING', $6, $7, $8, $9)`,
    [o.id, o.orderId, o.riderId, o.decisionId, o.attemptNo, o.isBatch, o.payoutPaise, o.sentAt, o.expiresAt],
  );
}

export async function findOffer(db: Queryable, id: string): Promise<OfferRow | null> {
  const r = await one<RawOffer>(db, `SELECT ${OFFER_COLS} FROM offers WHERE id = $1`, [id]);
  return r && mapOffer(r);
}

export async function pendingOfferForOrder(db: Queryable, orderId: string): Promise<OfferRow | null> {
  const r = await one<RawOffer>(db, `SELECT ${OFFER_COLS} FROM offers WHERE order_id = $1 AND status = 'PENDING'`, [
    orderId,
  ]);
  return r && mapOffer(r);
}

export async function pendingOfferForRider(db: Queryable, riderId: string): Promise<OfferRow | null> {
  const r = await one<RawOffer>(db, `SELECT ${OFFER_COLS} FROM offers WHERE rider_id = $1 AND status = 'PENDING'`, [
    riderId,
  ]);
  return r && mapOffer(r);
}

export async function offersForOrder(db: Queryable, orderId: string): Promise<OfferRow[]> {
  return (
    await many<RawOffer>(db, `SELECT ${OFFER_COLS} FROM offers WHERE order_id = $1 ORDER BY attempt_no, sent_at`, [
      orderId,
    ])
  ).map(mapOffer);
}

/**
 * Conditional offer update: only from PENDING (and, for accept, only before expiry — INV-5).
 * Returns the updated row or null if someone else got there first.
 */
export async function closeOfferIf(
  tx: Queryable,
  id: string,
  to: Exclude<OfferStatus, 'PENDING'>,
  now: Date,
  opts: { requireNotExpired?: boolean; declineReason?: string | null } = {},
): Promise<OfferRow | null> {
  const r = await one<RawOffer>(
    tx,
    `UPDATE offers SET status = $2, responded_at = $3, decline_reason = $4
      WHERE id = $1 AND status = 'PENDING' AND ($5::boolean = false OR expires_at > $3)
      RETURNING ${OFFER_COLS}`,
    [id, to, now, opts.declineReason ?? null, opts.requireNotExpired ?? false],
  );
  return r && mapOffer(r);
}

// ---------- alerts & audit ----------
export async function insertAlert(
  db: Queryable,
  a: {
    type: string;
    severity: 'info' | 'warn' | 'critical';
    orderId?: string;
    riderId?: string;
    message: string;
    at: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO alerts (id, type, severity, order_id, rider_id, message, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [uuidv7(a.at.getTime()), a.type, a.severity, a.orderId ?? null, a.riderId ?? null, a.message, a.at],
  );
}

export async function insertAudit(
  db: Queryable,
  a: {
    actorUserId: string;
    action: string;
    targetType: string;
    targetId: string | null;
    reason: string;
    details?: Record<string, unknown>;
    at: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, reason, details, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      uuidv7(a.at.getTime()),
      a.actorUserId,
      a.action,
      a.targetType,
      a.targetId,
      a.reason,
      JSON.stringify(a.details ?? {}),
      a.at,
    ],
  );
}

/** The stored candidate record of one rider in one decision (for the ETA prediction row, T31). */
export async function candidateInDecision(
  db: Queryable,
  decisionId: string,
  riderId: string,
): Promise<{ candidate: CandidateRecord; etaModelVersion: string; decidedAt: Date } | null> {
  const r = await one<{ candidate: CandidateRecord | null; eta: string | null; decided_at: Date }>(
    db,
    `SELECT (SELECT c FROM jsonb_array_elements(candidates) c WHERE c->>'riderId' = $2 LIMIT 1) AS candidate,
            model_versions->>'eta' AS eta, decided_at
       FROM dispatch_decisions WHERE id = $1`,
    [decisionId, riderId],
  );
  return r?.candidate
    ? { candidate: r.candidate, etaModelVersion: r.eta ?? 'heuristic', decidedAt: r.decided_at }
    : null;
}
