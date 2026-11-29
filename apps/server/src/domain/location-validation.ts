// Decides whether a rider GPS ping is trustworthy — docs/DISPATCH_ENGINE.md §10.
// Rejected pings never move the rider on the map or affect dispatch.
import type { LocationRejectReason } from '@de/shared';
import { haversineM, inBBox, type BBox, type LatLng } from './geo.ts';
import { err, ok, type Result } from './result.ts';

export const MAX_ACCURACY_M = 100;
export const MAX_FUTURE_SKEW_MS = 5_000;
export const MAX_PING_AGE_MS = 30_000;
/** 120 km/h in m/s — anything faster between two pings is a GPS jump ("teleport"). */
export const MAX_SPEED_MPS = 120 / 3.6;

export interface Ping extends LatLng {
  accuracyM: number;
  recordedAt: Date;
}

export interface PreviousPing extends LatLng {
  recordedAt: Date;
}

export function validatePing(
  ping: Ping,
  previous: PreviousPing | null,
  now: Date,
  cityBbox: BBox,
): Result<true, LocationRejectReason> {
  if (!inBBox(ping, cityBbox)) return err('OUT_OF_BOUNDS');
  if (ping.accuracyM > MAX_ACCURACY_M) return err('LOW_ACCURACY');

  const ageMs = now.getTime() - ping.recordedAt.getTime();
  if (ageMs < -MAX_FUTURE_SKEW_MS) return err('FUTURE_TIMESTAMP');
  if (ageMs > MAX_PING_AGE_MS) return err('TOO_OLD');

  if (previous) {
    const dtMs = ping.recordedAt.getTime() - previous.recordedAt.getTime();
    if (dtMs <= 0) return err('OUT_OF_ORDER');
    const speedMps = haversineM(previous, ping) / (dtMs / 1000);
    if (speedMps > MAX_SPEED_MPS) return err('TELEPORT');
  }
  return ok(true);
}
