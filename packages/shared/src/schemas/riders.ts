// Rider contracts (shift + location) — docs/API.md §6. Offers/tasks are added in Phase 2.
import { z } from 'zod';
import { LOCATION_REJECT_REASONS, RIDER_LIVE_STATUSES } from '../enums.ts';
import { IsoDateTime, Uuid } from './common.ts';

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
