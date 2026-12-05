// Rider contracts — docs/API.md §6: shift, location, offers, tasks, earnings.
import { z } from 'zod';
import { DECLINE_REASONS, LOCATION_REJECT_REASONS, ORDER_STATUSES, RIDER_LIVE_STATUSES } from '../enums.ts';
import { IsoDateTime, LatLng, Paise, Uuid } from './common.ts';

export const LocationPing = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().max(10_000),
  speedMps: z.number().nonnegative().max(100).optional(),
  headingDeg: z.number().min(0).max(360).optional(),
  recordedAt: IsoDateTime,
});
export type LocationPing = z.infer<typeof LocationPing>;

export const LocationBatchRequest = z.strictObject({ pings: z.array(LocationPing).min(1).max(30) });
export type LocationBatchRequest = z.infer<typeof LocationBatchRequest>;

export const LocationBatchResponse = z.object({
  accepted: z.number().int(),
  rejected: z.array(z.object({ index: z.number().int(), reason: z.enum(LOCATION_REJECT_REASONS) })),
});

export const ShiftResponse = z.object({ shiftId: Uuid, status: z.enum(RIDER_LIVE_STATUSES) });

// ---------- Phase 2: offers, tasks, earnings ----------
export const DeclineOfferRequest = z.strictObject({ reason: z.enum(DECLINE_REASONS) });

export const OfferView = z.object({
  id: Uuid,
  orderId: Uuid,
  restaurant: z.object({ name: z.string(), location: LatLng }),
  dropArea: z.object({ zoneName: z.string(), approxDistanceM: z.number().int() }),
  pickupDistanceM: z.number().int().nullable(),
  payoutPaise: Paise,
  isBatch: z.boolean(),
  sentAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type OfferView = z.infer<typeof OfferView>;

export const RiderTask = z.object({
  orderId: Uuid,
  status: z.enum(ORDER_STATUSES),
  nextAction: z.enum(['ARRIVE_PICKUP', 'PICK_UP', 'DELIVER']),
  restaurant: z.object({ name: z.string(), location: LatLng }),
  drop: LatLng,
  dropAddress: z.string(),
  foodReady: z.boolean(),
  payoutPaise: Paise,
});
export type RiderTask = z.infer<typeof RiderTask>;

export const EarningsQuery = z.strictObject({ date: z.iso.date().optional() });
export const Earnings = z.object({
  date: z.string(),
  deliveries: z.number().int(),
  payoutPaise: Paise,
  onlineSec: z.number().int(),
});

export const RetryDispatchRequest = z.strictObject({ reason: z.string().trim().min(1).max(200) });

// ---------- Phase 3: rider app (T26) ----------
/** GET /rider/shift: what the rider app needs after a reload. */
export const RiderShiftState = z.object({
  onShift: z.boolean(),
  shiftId: Uuid.nullable(),
  startedAt: IsoDateTime.nullable(),
  status: z.enum(RIDER_LIVE_STATUSES),
  activeOrders: z.number().int(),
  gpsAgeSec: z.number().int().nullable(),
});
export type RiderShiftState = z.infer<typeof RiderShiftState>;

export const RiderTaskUpdatedEvent = z.object({ orderId: Uuid, status: z.enum(ORDER_STATUSES) });
export const RiderOfferCancelledEvent = z.object({ offerId: Uuid, reason: z.string() });
