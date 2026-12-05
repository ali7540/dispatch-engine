// Test double for the ML service (testing.md: ML is always fake in unit/integration/e2e tests).
// By default it answers like a model that is 10 % slower than the heuristic, with its own version string,
// and records every call; `down = true` makes it behave like the real client with the service unreachable.
import { baselineEtaSec, seasonalNaive } from '../../domain/ml-baselines.ts';
import { HEURISTIC_VERSION, type DemandPrediction, type EtaItem, type EtaPrediction, type MlClient } from './types.ts';

export class FakeMlClient implements MlClient {
  etaCalls: EtaItem[][] = [];
  down = false;

  constructor(
    readonly modelVersion = 'fake-eta-v1',
    private readonly factor = 1.1,
  ) {}

  async predictEta(items: EtaItem[]): Promise<EtaPrediction> {
    this.etaCalls.push(items);
    if (this.down) return { seconds: items.map(baselineEtaSec), modelVersion: HEURISTIC_VERSION };
    return { seconds: items.map((i) => Math.round(baselineEtaSec(i) * this.factor)), modelVersion: this.modelVersion };
  }

  async predictDemand(req: Parameters<MlClient['predictDemand']>[0]): Promise<DemandPrediction> {
    return {
      forecasts: seasonalNaive(req.asOf, req.history, req.horizon).map((p) => ({
        zoneId: p.zoneId,
        bucketStart: p.bucketStart,
        predicted: p.orders,
      })),
      modelVersion: this.down ? HEURISTIC_VERSION : 'fake-demand-v1',
    };
  }
}
