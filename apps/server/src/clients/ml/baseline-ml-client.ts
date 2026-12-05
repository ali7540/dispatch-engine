// Used when no ML service is configured (ML_SERVICE_URL unset): baselines only, no network.
import { baselineEtaSec, seasonalNaive } from '../../domain/ml-baselines.ts';
import { HEURISTIC_VERSION, type MlClient } from './types.ts';

export const baselineMlClient: MlClient = {
  predictEta: async (items) => ({ seconds: items.map(baselineEtaSec), modelVersion: HEURISTIC_VERSION }),
  predictDemand: async (req) => ({
    forecasts: seasonalNaive(req.asOf, req.history, req.horizon).map((p) => ({
      zoneId: p.zoneId,
      bucketStart: p.bucketStart,
      predicted: p.orders,
    })),
    modelVersion: HEURISTIC_VERSION,
  }),
};
