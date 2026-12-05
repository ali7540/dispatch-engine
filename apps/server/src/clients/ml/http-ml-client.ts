// HTTP client for services/ml (ADR-0008): 150 ms timeout, circuit breaker, metrics, heuristic fallback.
// It never throws: dispatch must keep working with the ML service down (ai-safety.md).
import type { Logger } from '../../config/logger.ts';
import { baselineEtaSec, seasonalNaive } from '../../domain/ml-baselines.ts';
import type { Clock } from '../../lib/clock.ts';
import type { Metrics } from '../../lib/metrics.ts';
import { CircuitBreaker, ML_BREAKER, type BreakerOptions } from './breaker.ts';
import {
  HEURISTIC_VERSION,
  type DemandPoint,
  type DemandPrediction,
  type EtaItem,
  type EtaPrediction,
  type MlClient,
} from './types.ts';

const MAX_ETA_ITEMS = 100; // ML_PIPELINE §5

type Endpoint = 'eta' | 'demand';
type FailReason = 'timeout' | 'error' | 'bad_response' | 'breaker_open';

export interface HttpMlClientOptions {
  baseUrl: string;
  token: string;
  timeoutMs: number;
  clock: Clock;
  metrics: Metrics;
  logger: Logger;
  breaker?: BreakerOptions;
}

export class HttpMlClient implements MlClient {
  readonly breaker: CircuitBreaker;
  private readonly log: Logger;

  constructor(private readonly o: HttpMlClientOptions) {
    this.breaker = new CircuitBreaker(o.clock, o.breaker ?? ML_BREAKER);
    this.log = o.logger.child({ module: 'ml-client' });
  }

  async predictEta(items: EtaItem[]): Promise<EtaPrediction> {
    const fallback = (): EtaPrediction => ({ seconds: items.map(baselineEtaSec), modelVersion: HEURISTIC_VERSION });
    if (items.length === 0) return fallback();
    const chunks: EtaItem[][] = [];
    for (let i = 0; i < items.length; i += MAX_ETA_ITEMS) chunks.push(items.slice(i, i + MAX_ETA_ITEMS));
    const seconds: number[] = [];
    let modelVersion = HEURISTIC_VERSION;
    for (const chunk of chunks) {
      const body = {
        items: chunk.map((i) => ({
          fromLat: i.from.lat,
          fromLng: i.from.lng,
          toLat: i.to.lat,
          toLng: i.to.lng,
          hour: i.hour,
          dow: i.dow,
          zoneId: i.zoneId ?? null,
          riderSpeed7d: i.riderSpeed7d ?? null,
          citySpeed60m: i.citySpeed60m ?? null,
        })),
      };
      const res = await this.call<{ modelVersion: string; seconds: number[] }>('eta', '/predict/eta', body);
      if (!res || !Array.isArray(res.seconds) || res.seconds.length !== chunk.length || !res.modelVersion) {
        if (res) this.fail('eta', 'bad_response');
        return fallback(); // all-or-nothing: never mix model and heuristic numbers in one decision
      }
      seconds.push(...res.seconds.map((s) => Math.max(0, Math.round(s))));
      modelVersion = res.modelVersion;
    }
    return { seconds, modelVersion };
  }

  async predictDemand(req: { asOf: string; history: DemandPoint[]; horizon: number }): Promise<DemandPrediction> {
    const res = await this.call<DemandPrediction>('demand', '/predict/demand', req);
    if (res && Array.isArray(res.forecasts) && res.modelVersion) return res;
    if (res) this.fail('demand', 'bad_response');
    return {
      forecasts: seasonalNaive(req.asOf, req.history, req.horizon).map((p) => ({
        zoneId: p.zoneId,
        bucketStart: p.bucketStart,
        predicted: p.orders,
      })),
      modelVersion: HEURISTIC_VERSION,
    };
  }

  /** POST with timeout + breaker. Returns the parsed body, or null when the caller must fall back. */
  private async call<T>(endpoint: Endpoint, path: string, body: unknown): Promise<T | null> {
    if (!this.breaker.allow()) {
      this.o.metrics.mlFallbacks.inc({ endpoint, reason: 'breaker_open' });
      return null;
    }
    const end = this.o.metrics.mlCallDuration.startTimer({ endpoint });
    try {
      const res = await fetch(`${this.o.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ml-token': this.o.token },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.o.timeoutMs),
      });
      if (!res.ok) {
        end({ outcome: 'error' });
        this.fail(endpoint, 'error', `HTTP ${res.status}`);
        return null;
      }
      const json = (await res.json()) as T;
      end({ outcome: 'ok' });
      this.breaker.success();
      return json;
    } catch (err) {
      const timeout = err instanceof DOMException && err.name === 'TimeoutError';
      end({ outcome: timeout ? 'timeout' : 'error' });
      this.fail(endpoint, timeout ? 'timeout' : 'error', (err as Error).message);
      return null;
    }
  }

  private fail(endpoint: Endpoint, reason: FailReason, detail?: string): void {
    this.breaker.failure();
    this.o.metrics.mlFallbacks.inc({ endpoint, reason });
    this.log.warn({ endpoint, reason, detail, breaker: this.breaker.state() }, 'ml call failed; using the heuristic');
  }
}
