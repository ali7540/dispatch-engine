// Demand forecast (T32): the worker refreshes forecasts every 5 min; ops reads them next to idle riders and
// gets display-only repositioning suggestions (PRD FR-OPS-5).
import type { DemandForecastView } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import * as repo from './repo.ts';

export const ML_REFRESH_MS = 5 * 60_000; // ML_PIPELINE §4
const HISTORY_MS = 2 * 86_400_000; // the model's longest lag is "same time yesterday" (+ rolling day)
const BUCKET_MS = 15 * 60_000;
const HORIZON = 4;
/** An idle rider can take about 2 orders an hour (≈ 30 min per delivery, SIMULATOR.md §1). */
export const ORDERS_PER_RIDER_HOUR = 2;

export function createDemandService(deps: AppDeps) {
  const { db, clock } = deps;

  return {
    /** Worker job: forecast the next hour for every zone and store it. Returns the number of rows stored. */
    async refresh(): Promise<number> {
      const now = clock.now();
      const currentBucket = new Date(Math.floor(now.getTime() / BUCKET_MS) * BUCKET_MS);
      const history = await repo.zoneHistory(db, new Date(currentBucket.getTime() - HISTORY_MS), currentBucket);
      const res = await deps.ml.predictDemand({
        asOf: now.toISOString(),
        history: history.map((h) => ({
          zoneId: h.zone_id,
          bucketStart: h.bucket_start.toISOString(),
          orders: h.orders,
        })),
        horizon: HORIZON,
      });
      await repo.storeForecasts(db, res.forecasts, res.modelVersion, now);
      return res.forecasts.length;
    },

    async view(horizonMin: number): Promise<DemandForecastView> {
      const now = clock.now();
      const from = new Date(Math.floor(now.getTime() / BUCKET_MS) * BUCKET_MS + BUCKET_MS);
      const to = new Date(from.getTime() + horizonMin * 60_000);
      const [rows, zones] = await Promise.all([repo.latestForecasts(db, from, to), repo.zonesWithIdleRiders(db)]);
      const byZone = new Map<string, { start: string; predicted: number }[]>();
      for (const r of rows) {
        const list = byZone.get(r.zone_id) ?? [];
        list.push({ start: r.bucket_start.toISOString(), predicted: Math.round(r.predicted_orders * 10) / 10 });
        byZone.set(r.zone_id, list);
      }
      const capacity = (idle: number) => (idle * ORDERS_PER_RIDER_HOUR * horizonMin) / 60;
      const stats = zones.map((z) => {
        const buckets = byZone.get(z.id) ?? [];
        const predictedTotal = Math.round(buckets.reduce((s, b) => s + b.predicted, 0) * 10) / 10;
        return { z, buckets, predictedTotal, surplus: capacity(z.idle) - predictedTotal };
      });
      const newest = rows.reduce<(typeof rows)[number] | null>(
        (a, r) => (!a || r.created_at > a.created_at ? r : a),
        null,
      );
      return {
        generatedAt: newest?.created_at.toISOString() ?? null,
        modelVersion: newest?.model_version ?? null,
        horizonMin,
        zones: stats.map(({ z, buckets, predictedTotal, surplus }) => {
          let suggestion: DemandForecastView['zones'][number]['suggestion'] = null;
          if (buckets.length > 0 && surplus < 0) {
            const shortfallRiders = Math.ceil(-surplus / ((ORDERS_PER_RIDER_HOUR * horizonMin) / 60));
            const donor = stats
              .filter((s) => s.z.id !== z.id && s.surplus >= (ORDERS_PER_RIDER_HOUR * horizonMin) / 60)
              .sort((a, b) => b.surplus - a.surplus)[0];
            const spare = donor ? Math.floor(donor.surplus / ((ORDERS_PER_RIDER_HOUR * horizonMin) / 60)) : 0;
            suggestion = {
              shortfallRiders,
              fromZoneId: donor?.z.id ?? null,
              fromZoneName: donor?.z.name ?? null,
              message: donor
                ? `${z.name} needs ~${shortfallRiders} more idle riders in the next ${horizonMin} min; ${donor.z.name} has ${spare} to spare.`
                : `${z.name} needs ~${shortfallRiders} more idle riders in the next ${horizonMin} min; no zone has spare riders.`,
            };
          }
          return { zoneId: z.id, zoneName: z.name, buckets, predictedTotal, availableRiders: z.idle, suggestion };
        }),
      };
    },
  };
}
