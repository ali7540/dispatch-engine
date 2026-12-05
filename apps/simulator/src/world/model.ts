// Behaviour of the synthetic city: travel speeds, demand curve, rider personalities (SIMULATOR.md §1).
// The dispatcher never sees these "true" values — it only sees GPS and its own heuristics, as in reality.
import type { LatLng } from '../../../server/src/domain/geo.ts';
import { DETOUR_FACTOR, haversineM } from '../../../server/src/domain/geo.ts';
import type { SeededRng } from '../../../server/src/lib/clock.ts';

export const IST_OFFSET_MS = 5.5 * 3600_000;
/** Simulated runs happen on this (arbitrary) IST date. */
export const SIM_DATE = '2026-12-01';

export function localToEpochMs(hhmm: string): number {
  return Date.parse(`${SIM_DATE}T${hhmm}:00Z`) - IST_OFFSET_MS;
}
export const localHourOf = (t: number): number =>
  new Date(t + IST_OFFSET_MS).getUTCHours() + new Date(t + IST_OFFSET_MS).getUTCMinutes() / 60;

/** Relative demand by local hour (lunch and dinner peaks). Average over the evening ≈ 1. */
export function demandCurve(localHour: number): number {
  const lunch = Math.exp(-((localHour - 13) ** 2) / 1.5);
  const dinner = Math.exp(-((localHour - 20.5) ** 2) / 2);
  return 0.25 + 0.6 * lunch + 1.0 * dinner;
}

/** True rider speed in m/s for an hour (peaks are congested). */
export function trueSpeedMps(localHour: number): number {
  const peak = (localHour >= 12 && localHour < 14) || (localHour >= 19 && localHour < 22);
  return peak ? 4.3 : 5.6;
}

/** Normal sample (Box–Muller). */
export function gaussian(rng: SeededRng, mu = 0, sigma = 1): number {
  const u = Math.max(1e-12, rng.next());
  const v = rng.next();
  return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export const logNormal = (rng: SeededRng, median: number, sigma: number) => median * Math.exp(gaussian(rng, 0, sigma));

/** Seconds a rider actually needs between two points (with personal speed factor and noise). */
export function trueTravelSec(rng: SeededRng, from: LatLng, to: LatLng, speedMps: number, riderFactor: number): number {
  const meters = haversineM(from, to) * DETOUR_FACTOR;
  return Math.max(30, Math.round((meters / (speedMps * riderFactor)) * logNormal(rng, 1, 0.12)));
}

/** True probability a rider accepts (unknown to the dispatcher, which only sees past behaviour). */
export function trueAcceptProbability(base: number, pickupKm: number, delta: number): number {
  return Math.min(0.99, Math.max(0.05, (base + delta) * Math.exp(-Math.max(0, pickupKm - 2) / 3)));
}

/** Random point within `radiusM` of `center` (uniform over the disk), clamped to the city box. */
export function pointNear(
  rng: SeededRng,
  center: LatLng,
  radiusM: number,
  box: { minLat: number; maxLat: number; minLng: number; maxLng: number },
): LatLng {
  const r = radiusM * Math.sqrt(rng.next());
  const a = 2 * Math.PI * rng.next();
  const lat = center.lat + (r * Math.cos(a)) / 111_320;
  const lng = center.lng + (r * Math.sin(a)) / (111_320 * Math.cos((center.lat * Math.PI) / 180));
  return {
    lat: Math.min(box.maxLat - 1e-4, Math.max(box.minLat + 1e-4, lat)),
    lng: Math.min(box.maxLng - 1e-4, Math.max(box.minLng + 1e-4, lng)),
  };
}
