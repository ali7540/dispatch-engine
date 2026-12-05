// Estimates the scorer needs: pickup ETA (heuristic) and acceptance probability (DISPATCH_ENGINE §6).
// The ML service can replace the ETA (Phase 4); the heuristic is always the fallback.
import { DEFAULT_SPEED_MPS, DETOUR_FACTOR, haversineM, type LatLng } from '../geo.ts';

const IST_OFFSET_MIN = 330;
/** Local (IST) hour 0–23 of an instant. The city runs on IST whatever the server's time zone. */
export const istHourOf = (d: Date): number => Math.floor(((d.getTime() / 60_000 + IST_OFFSET_MIN) % 1440) / 60);

/** Local (IST) day of week, 0 = Monday … 6 = Sunday (ML features). */
export const istDowOf = (d: Date): number => (new Date(d.getTime() + IST_OFFSET_MIN * 60_000).getUTCDay() + 6) % 7;

/** Zone/hour speed table can be passed in later; default 5.5 m/s, peak hours slower. */
export function speedFor(hourOfDay: number): number {
  const peak = (hourOfDay >= 12 && hourOfDay < 14) || (hourOfDay >= 19 && hourOfDay < 22);
  return peak ? 4.2 : DEFAULT_SPEED_MPS;
}

export function heuristicEtaSec(from: LatLng, to: LatLng, speedMps: number = DEFAULT_SPEED_MPS): number {
  return Math.round((haversineM(from, to) * DETOUR_FACTOR) / speedMps);
}

const PRIOR_RATE = 0.8;
const PRIOR_WEIGHT = 10; // pseudo-offers

/**
 * p = clamp(base × distanceFactor × payoutFactor, 0.05, 0.98)
 * base: rider's 7-day acceptance (smoothed towards 0.8 with 10 pseudo-offers when the offer count is known); distance beyond 2 km lowers it; better pay raises it a little.
 */
export function acceptanceProbability(input: {
  rate7d: number | null;
  offers7d?: number;
  pickupKm: number;
  payoutPaise: number;
  medianPayoutPaise?: number;
}): number {
  let base: number;
  if (input.rate7d === null) base = PRIOR_RATE;
  else if (input.offers7d === undefined)
    base = input.rate7d; // already smoothed upstream
  else base = (input.rate7d * input.offers7d + PRIOR_RATE * PRIOR_WEIGHT) / (input.offers7d + PRIOR_WEIGHT);
  const distanceFactor = Math.exp(-Math.max(0, input.pickupKm - 2) / 4);
  const payoutFactor = Math.min(1.1, input.payoutPaise / (input.medianPayoutPaise ?? input.payoutPaise));
  return Math.min(0.98, Math.max(0.05, base * distanceFactor * payoutFactor));
}
