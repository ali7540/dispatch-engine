// Baselines every ML model must beat (ADR-0008), and the fallback when the ML service is down.
// They are implemented identically in services/ml/app/baselines.py; a shared fixture
// (services/ml/tests/fixtures/eta_parity.json) checks both languages agree (T30 AC4).
import { heuristicEtaSec, speedFor } from './dispatch/estimates.ts';
import type { LatLng } from './geo.ts';

export interface EtaItem {
  from: LatLng;
  to: LatLng;
  /** Local (IST) hour 0–23 at prediction time. */
  hour: number;
  /** 0 = Monday … 6 = Sunday. */
  dow: number;
  zoneId?: string;
  riderSpeed7d?: number | null;
  /** City-wide road m/s over legs that finished in the last hour ("conditions now"), T31. */
  citySpeed60m?: number | null;
}

/** ETA baseline: haversine × detour factor / hour-of-day speed (ML_PIPELINE §3). */
export const baselineEtaSec = (item: EtaItem): number => heuristicEtaSec(item.from, item.to, speedFor(item.hour));

export interface DemandPoint {
  zoneId: string;
  bucketStart: string; // ISO, 15-min aligned
  orders: number;
}

const BUCKET_MS = 15 * 60_000;
const DAY_MS = 24 * 3600_000;

/**
 * Demand baseline: seasonal naive — the same bucket yesterday, else the same bucket last week, else 0
 * (ML_PIPELINE §4). Forecasts `horizon` buckets after `asOf` for every zone present in `history`.
 */
export function seasonalNaive(asOf: string, history: DemandPoint[], horizon: number): DemandPoint[] {
  const byKey = new Map(history.map((h) => [`${h.zoneId}|${Date.parse(h.bucketStart)}`, h.orders]));
  const zones = [...new Set(history.map((h) => h.zoneId))].sort();
  const first = Math.floor(Date.parse(asOf) / BUCKET_MS) * BUCKET_MS + BUCKET_MS;
  const out: DemandPoint[] = [];
  for (const zoneId of zones)
    for (let i = 0; i < horizon; i++) {
      const t = first + i * BUCKET_MS;
      const orders = byKey.get(`${zoneId}|${t - DAY_MS}`) ?? byKey.get(`${zoneId}|${t - 7 * DAY_MS}`) ?? 0;
      out.push({ zoneId, bucketStart: new Date(t).toISOString(), orders });
    }
  return out;
}
