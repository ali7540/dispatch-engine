// Ops contracts — docs/API.md §7: orders, order detail with the decision explainer, reassign, zones, riders, audit.
import { z } from 'zod';
import { DISPATCH_STRATEGIES, OFFER_STATUSES, ORDER_STATUSES, RIDER_LIVE_STATUSES } from '../enums.ts';
import { IsoDateTime, LatLng, Paise, Uuid } from './common.ts';
import { Order } from './orders.ts';

const BoolString = z.enum(['true', 'false']).transform((v) => v === 'true');

export const OpsOrdersQuery = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  zoneId: Uuid.optional(),
  late: BoolString.optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});
export type OpsOrdersQuery = z.infer<typeof OpsOrdersQuery>;

export const OpsOrderListItem = z.object({
  id: Uuid,
  status: z.enum(ORDER_STATUSES),
  restaurantName: z.string(),
  pickup: LatLng,
  pickupZoneId: Uuid,
  dropZoneId: Uuid,
  totalPaise: Paise,
  placedAt: IsoDateTime,
  promisedAt: IsoDateTime.nullable(),
  deliveredAt: IsoDateTime.nullable(),
  assignedRider: z.object({ id: Uuid, firstName: z.string() }).nullable(),
  late: z.boolean(),
});
export type OpsOrderListItem = z.infer<typeof OpsOrderListItem>;

/** Cost terms of one candidate (DISPATCH_ENGINE §5.2). Lower total cost wins. */
export const CostTerms = z.object({
  food: z.number(),
  wait: z.number(),
  eta: z.number(),
  acc: z.number(),
  stale: z.number(),
  load: z.number(),
  batch: z.number(),
  fair: z.number(),
});
export type CostTerms = z.infer<typeof CostTerms>;

export const CandidateBreakdown = z.object({
  rank: z.number().int(),
  riderId: Uuid,
  riderName: z.string(),
  distanceM: z.number(),
  etaPickupSec: z.number(),
  arrivalAt: IsoDateTime,
  riderWaitSec: z.number(),
  foodWaitSec: z.number(),
  pAccept: z.number(),
  gpsAgeSec: z.number(),
  activeOrders: z.number().int(),
  isBatch: z.boolean(),
  idleMinutes: z.number(),
  terms: CostTerms,
  cost: z.number(),
});
export type CandidateBreakdown = z.infer<typeof CandidateBreakdown>;

export const DispatchDecision = z.object({
  id: Uuid,
  orderId: Uuid,
  attemptNo: z.number().int(),
  strategy: z.enum(DISPATCH_STRATEGIES),
  configVersion: z.number().int().nullable(),
  decidedAt: IsoDateTime,
  latencyMs: z.number(),
  radiusM: z.number().int(),
  candidatesConsidered: z.number().int(),
  chosenRiderId: Uuid.nullable(),
  outcome: z.enum(['OFFERED', 'NO_CANDIDATES', 'RESERVATION_FAILED']),
  weights: z.record(z.string(), z.number()),
  modelVersions: z.record(z.string(), z.string()),
  candidates: z.array(CandidateBreakdown),
});
export type DispatchDecision = z.infer<typeof DispatchDecision>;

export const OpsOffer = z.object({
  id: Uuid,
  riderId: Uuid,
  riderName: z.string(),
  attemptNo: z.number().int(),
  status: z.enum(OFFER_STATUSES),
  isBatch: z.boolean(),
  payoutPaise: Paise,
  sentAt: IsoDateTime,
  expiresAt: IsoDateTime,
  respondedAt: IsoDateTime.nullable(),
  declineReason: z.string().nullable(),
});
export type OpsOffer = z.infer<typeof OpsOffer>;

export const OrderEventView = z.object({
  type: z.string(),
  at: IsoDateTime,
  actorUserId: Uuid.nullable(),
  payload: z.record(z.string(), z.unknown()),
});

export const OpsOrderDetail = Order.extend({
  pickupZoneId: Uuid,
  late: z.boolean(),
  timeline: z.array(OrderEventView),
  offers: z.array(OpsOffer),
  decisions: z.array(DispatchDecision),
});
export type OpsOrderDetail = z.infer<typeof OpsOrderDetail>;

/** Reassigning always re-dispatches without the current rider; picking a specific rider is not offered (v1). */
export const ReassignRequest = z.strictObject({ reason: z.string().trim().min(3).max(200) });

export const Zone = z.object({
  id: Uuid,
  name: z.string(),
  /** GeoJSON Polygon: coordinates are [lng, lat] — convert with lib/geo.ts on the web. */
  boundary: z.object({ type: z.literal('Polygon'), coordinates: z.array(z.array(z.tuple([z.number(), z.number()]))) }),
});
export type Zone = z.infer<typeof Zone>;

export const OpsRiderDetail = z.object({
  id: Uuid,
  name: z.string(),
  vehicle: z.string(),
  accountStatus: z.string(),
  status: z.enum(RIDER_LIVE_STATUSES),
  location: LatLng.nullable(),
  gpsAgeSec: z.number().int().nullable(),
  activeOrders: z.number().int(),
  shiftStartedAt: IsoDateTime.nullable(),
  recentOffers: z.array(OpsOffer.omit({ riderName: true }).extend({ orderId: Uuid })),
});
export type OpsRiderDetail = z.infer<typeof OpsRiderDetail>;

/** Suspending a rider takes them offline and re-dispatches what they have not picked up yet (T36). */
export const SuspendRiderRequest = z.strictObject({ reason: z.string().trim().min(3).max(200) });
export const SuspendRiderResponse = z.object({
  riderId: Uuid,
  accountStatus: z.literal('SUSPENDED'),
  offerWithdrawn: z.boolean(),
  redispatchedOrderIds: z.array(Uuid),
  /** Orders already picked up: food is in the bag, so ops get a critical alert instead. */
  alertedOrderIds: z.array(Uuid),
});
export type SuspendRiderResponse = z.infer<typeof SuspendRiderResponse>;

/** `bbox=minLng,minLat,maxLng,maxLat` (GeoJSON order). */
export const OpsRidersQuery = z.strictObject({
  bbox: z
    .string()
    .transform((v) => v.split(',').map(Number))
    .pipe(
      z
        .tuple([z.number(), z.number(), z.number(), z.number()])
        .refine(([a, b, c, d]) => a < c && b < d, 'bbox must be minLng,minLat,maxLng,maxLat'),
    )
    .optional(),
  status: z.enum(RIDER_LIVE_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(5000),
});
export const OpsRiderListItem = z.object({
  id: Uuid,
  lat: z.number(),
  lng: z.number(),
  status: z.enum(RIDER_LIVE_STATUSES),
  gpsAgeSec: z.number().int().nullable(),
  activeOrders: z.number().int(),
});
export type OpsRiderListItem = z.infer<typeof OpsRiderListItem>;

export const ZoneStatsQuery = z.strictObject({ window: z.enum(['15m', '1h']).default('15m') });
export const ZoneStats = z.object({
  zoneId: Uuid,
  window: z.enum(['15m', '1h']),
  onlineRiders: z.number().int(),
  idleRiders: z.number().int(),
  activeOrders: z.number().int(),
  avgPickupEtaSec: z.number().int().nullable(),
  /** Deliveries of the zone that finished late in the window plus open orders already past their promise. */
  lateOrders: z.number().int(),
});
export type ZoneStats = z.infer<typeof ZoneStats>;

export const AuditEntry = z.object({
  id: Uuid,
  actorUserId: Uuid.nullable(),
  actorName: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: Uuid.nullable(),
  reason: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
  createdAt: IsoDateTime,
});
export type AuditEntry = z.infer<typeof AuditEntry>;

/** Payload of `ops:riders-snapshot` (API §10). */
export const OpsRidersSnapshot = z.object({
  at: z.union([z.string(), z.number()]),
  riders: z.array(z.object({ id: Uuid, lat: z.number(), lng: z.number(), status: z.enum(RIDER_LIVE_STATUSES) })),
});
export type OpsRidersSnapshot = z.infer<typeof OpsRidersSnapshot>;

/** Payload of `ops:order-updated` (API §10). */
export const OpsOrderUpdatedEvent = z.object({
  orderId: Uuid,
  status: z.enum(ORDER_STATUSES),
  zoneId: Uuid.optional(),
  late: z.boolean().optional(),
});

// ---------- T28: analytics, dispatch config, alerts ----------
export const AnalyticsQuery = z.strictObject({
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  zoneId: Uuid.optional(),
});

/** KPIs of DISPATCH_ENGINE §13 over [from, to) by placement time (pickup zone when filtered). Nulls = no data. */
export const AnalyticsSummary = z.object({
  from: IsoDateTime,
  to: IsoDateTime,
  zoneId: Uuid.nullable(),
  orders: z.number().int(),
  delivered: z.number().int(),
  cancelled: z.number().int(),
  unassignable: z.number().int(),
  deliveryP50Sec: z.number().nullable(),
  deliveryP90Sec: z.number().nullable(),
  latePct: z.number().nullable(),
  riderWaitAvgSec: z.number().nullable(),
  foodWaitAvgSec: z.number().nullable(),
  offerAcceptancePct: z.number().nullable(),
  offersPerAssignedOrder: z.number().nullable(),
  utilisationPct: z.number().nullable(),
  dispatchLatencyP50Ms: z.number().nullable(),
  dispatchLatencyP95Ms: z.number().nullable(),
  dispatchLatencyP99Ms: z.number().nullable(),
});
export type AnalyticsSummary = z.infer<typeof AnalyticsSummary>;

export const TIMESERIES_METRICS = [
  'orders',
  'delivered',
  'late_pct',
  'delivery_p50_sec',
  'acceptance_pct',
  'dispatch_p95_ms',
] as const;
export type TimeseriesMetric = (typeof TIMESERIES_METRICS)[number];

export const TimeseriesQuery = AnalyticsQuery.extend({
  metric: z.enum(TIMESERIES_METRICS),
  bucket: z.enum(['5m', '15m', '1h']).default('15m'),
});
export const Timeseries = z.object({
  metric: z.enum(TIMESERIES_METRICS),
  bucket: z.enum(['5m', '15m', '1h']),
  points: z.array(z.object({ t: IsoDateTime, value: z.number().nullable() })),
});
export type Timeseries = z.infer<typeof Timeseries>;

/**
 * Allowed ranges for each scoring weight (DISPATCH_ENGINE §5.2 cost terms; defaults in server domain/dispatch/config.ts).
 * Wide enough to experiment, narrow enough that one typo can't make a single term dominate everything.
 */
export const WEIGHT_RANGES = {
  food: [0, 10],
  wait: [0, 10],
  eta: [0, 10],
  acc: [0, 2000],
  stale: [0, 50],
  load: [0, 1000],
  batch: [0, 1000],
  fair: [0, 60],
} as const;

export const DispatchWeights = z.strictObject(
  Object.fromEntries(Object.entries(WEIGHT_RANGES).map(([k, [min, max]]) => [k, z.number().min(min).max(max)])) as {
    [K in keyof typeof WEIGHT_RANGES]: z.ZodNumber;
  },
);
export type DispatchWeights = z.infer<typeof DispatchWeights>;

export const DispatchConfigView = z.object({
  version: z.number().int(),
  strategy: z.enum(DISPATCH_STRATEGIES),
  weights: DispatchWeights,
  reason: z.string().nullable(),
  updatedBy: z.string().nullable(),
  updatedAt: IsoDateTime.nullable(),
});
export type DispatchConfigView = z.infer<typeof DispatchConfigView>;

export const UpdateDispatchConfigRequest = z.strictObject({
  strategy: z.enum(DISPATCH_STRATEGIES),
  weights: DispatchWeights,
  reason: z.string().trim().min(3).max(200),
});
export type UpdateDispatchConfigRequest = z.infer<typeof UpdateDispatchConfigRequest>;

export const AlertView = z.object({
  id: Uuid,
  type: z.string(),
  severity: z.enum(['info', 'warn', 'critical']),
  orderId: Uuid.nullable(),
  riderId: Uuid.nullable(),
  message: z.string(),
  createdAt: IsoDateTime,
  resolvedAt: IsoDateTime.nullable(),
});
export type AlertView = z.infer<typeof AlertView>;

/** GET /ops/analytics/eta-accuracy: online pickup-ETA error per model version (T31, ML_PIPELINE §6). */
export const EtaAccuracy = z.object({
  from: IsoDateTime,
  to: IsoDateTime,
  items: z.array(
    z.object({ modelVersion: z.string(), n: z.number().int(), maeSec: z.number(), baselineMaeSec: z.number() }),
  ),
});
export type EtaAccuracy = z.infer<typeof EtaAccuracy>;

// ---------- T32: demand forecast + repositioning suggestions ----------
export const DemandForecastQuery = z.strictObject({
  horizonMin: z.coerce
    .number()
    .int()
    .refine((v) => [15, 30, 45, 60].includes(v), 'horizonMin: 15, 30, 45 or 60')
    .default(60),
});

export const DemandForecastView = z.object({
  generatedAt: IsoDateTime.nullable(),
  modelVersion: z.string().nullable(),
  horizonMin: z.number().int(),
  zones: z.array(
    z.object({
      zoneId: Uuid,
      zoneName: z.string(),
      buckets: z.array(z.object({ start: IsoDateTime, predicted: z.number() })),
      predictedTotal: z.number(),
      availableRiders: z.number().int(),
      /** Display-only advice; nothing is moved automatically (PRD FR-OPS-5). */
      suggestion: z
        .object({
          shortfallRiders: z.number().int(),
          fromZoneId: Uuid.nullable(),
          fromZoneName: z.string().nullable(),
          message: z.string(),
        })
        .nullable(),
    }),
  ),
});
export type DemandForecastView = z.infer<typeof DemandForecastView>;
