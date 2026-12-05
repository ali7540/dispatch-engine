// The ML client contract (ML_PIPELINE §6). Dispatch depends on this interface only, never on HTTP.
import type { DemandPoint, EtaItem } from '../../domain/ml-baselines.ts';

export type { DemandPoint, EtaItem };

/** "heuristic" whenever the answer came from the baseline instead of a model. */
export const HEURISTIC_VERSION = 'heuristic';

export interface EtaPrediction {
  seconds: number[];
  modelVersion: string;
}

export interface DemandPrediction {
  forecasts: { zoneId: string; bucketStart: string; predicted: number }[];
  modelVersion: string;
}

export interface MlClient {
  /** Never throws: on any failure the heuristic answers (modelVersion "heuristic"). */
  predictEta(items: EtaItem[]): Promise<EtaPrediction>;
  /** Never throws: on any failure the seasonal-naive baseline answers. */
  predictDemand(req: { asOf: string; history: DemandPoint[]; horizon: number }): Promise<DemandPrediction>;
}
