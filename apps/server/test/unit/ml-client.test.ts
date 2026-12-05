// T30: HttpMlClient timeout fallback (AC2), circuit breaker (AC3), baseline parity with Python (AC4).
// A tiny in-process HTTP server plays the ML service.
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CircuitBreaker } from '../../src/clients/ml/breaker.ts';
import { HttpMlClient } from '../../src/clients/ml/http-ml-client.ts';
import { silentLogger } from '../../src/config/logger.ts';
import { baselineEtaSec, seasonalNaive, type EtaItem } from '../../src/domain/ml-baselines.ts';
import { FixedClock } from '../../src/lib/clock.ts';
import { createMetrics } from '../../src/lib/metrics.ts';

type Handler = (
  body: { items?: unknown[] },
  headers: Record<string, string | string[] | undefined>,
) => {
  status: number;
  body?: unknown;
  delayMs?: number;
};

let server: Server | null = null;
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

async function fakeService(handler: Handler): Promise<string> {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const out = handler(JSON.parse(raw || '{}'), req.headers);
      setTimeout(() => {
        res.writeHead(out.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out.body ?? {}));
      }, out.delayMs ?? 0);
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const ITEM: EtaItem = { from: { lat: 12.97, lng: 77.6 }, to: { lat: 12.98, lng: 77.61 }, hour: 15, dow: 2 };

function client(baseUrl: string, clock = new FixedClock('2026-12-01T12:00:00Z'), timeoutMs = 150) {
  const metrics = createMetrics(false);
  return {
    c: new HttpMlClient({ baseUrl, token: 'test-ml-token', timeoutMs, clock, metrics, logger: silentLogger }),
    metrics,
    clock,
  };
}

describe('ml client', () => {
  it('uses the model answer and sends the token', async () => {
    let token: unknown;
    const url = await fakeService((body, headers) => {
      token = headers['x-ml-token'];
      return { status: 200, body: { modelVersion: 'eta-v1', seconds: (body.items ?? []).map(() => 321) } };
    });
    const { c } = client(url);
    expect(await c.predictEta([ITEM, ITEM])).toEqual({ seconds: [321, 321], modelVersion: 'eta-v1' });
    expect(token).toBe('test-ml-token');
  });

  it('timeout falls back to heuristic and labels model_versions.eta = "heuristic"', async () => {
    const url = await fakeService(() => ({
      status: 200,
      body: { modelVersion: 'eta-v1', seconds: [1] },
      delayMs: 300,
    }));
    const { c, metrics } = client(url, undefined, 50);
    const res = await c.predictEta([ITEM]);
    expect(res).toEqual({ seconds: [baselineEtaSec(ITEM)], modelVersion: 'heuristic' });
    const fallbacks = await metrics.registry.getSingleMetricAsString('ml_fallback_total');
    expect(fallbacks).toContain('reason="timeout"');
  });

  it('a wrong-length or malformed answer falls back as a whole (never mixes model and heuristic)', async () => {
    const url = await fakeService(() => ({ status: 200, body: { modelVersion: 'eta-v1', seconds: [1] } }));
    const { c } = client(url);
    expect((await c.predictEta([ITEM, ITEM])).modelVersion).toBe('heuristic');
  });

  it('breaker opens after 5 failures and closes after cooldown', async () => {
    let calls = 0;
    let healthy = false;
    const url = await fakeService((body) => {
      calls += 1;
      return healthy
        ? { status: 200, body: { modelVersion: 'eta-v1', seconds: (body.items ?? []).map(() => 100) } }
        : { status: 503 };
    });
    const { c, clock } = client(url);
    for (let i = 0; i < 5; i++) expect((await c.predictEta([ITEM])).modelVersion).toBe('heuristic');
    expect(calls).toBe(5);
    expect(c.breaker.state()).toBe('open');
    // Open: no network call at all.
    await c.predictEta([ITEM]);
    expect(calls).toBe(5);
    // After the 30 s cooldown one trial goes out; the service is back, so the breaker closes.
    clock.advance(30_000);
    healthy = true;
    expect(await c.predictEta([ITEM])).toEqual({ seconds: [100], modelVersion: 'eta-v1' });
    expect(calls).toBe(6);
    expect(c.breaker.state()).toBe('closed');
  });

  it('a failed half-open trial re-opens the breaker for another full cooldown', () => {
    const clock = new FixedClock(0);
    const b = new CircuitBreaker(clock);
    for (let i = 0; i < 5; i++) b.failure();
    clock.advance(30_000);
    expect(b.allow()).toBe(true);
    expect(b.allow()).toBe(false); // only one trial at a time
    b.failure();
    expect(b.state()).toBe('open');
    clock.advance(29_999);
    expect(b.state()).toBe('open');
  });

  it('failures spread over more than 30 s do not open the breaker', () => {
    const clock = new FixedClock(0);
    const b = new CircuitBreaker(clock);
    for (let i = 0; i < 5; i++) {
      b.failure();
      clock.advance(10_000);
    }
    expect(b.state()).toBe('closed');
  });

  it('service unreachable: demand falls back to seasonal naive', async () => {
    const { c } = client('http://127.0.0.1:9');
    const res = await c.predictDemand({
      asOf: '2026-12-02T10:00:00Z',
      history: [{ zoneId: 'z1', bucketStart: '2026-12-01T10:15:00Z', orders: 7 }],
      horizon: 2,
    });
    expect(res.modelVersion).toBe('heuristic');
    expect(res.forecasts).toEqual([
      { zoneId: 'z1', bucketStart: '2026-12-02T10:15:00.000Z', predicted: 7 },
      { zoneId: 'z1', bucketStart: '2026-12-02T10:30:00.000Z', predicted: 0 },
    ]);
  });
});

describe('baselines', () => {
  it('parity: TS heuristic ETA matches the shared fixture within 1 s on 100 rows (Python checks the same file)', () => {
    const fixture = JSON.parse(
      readFileSync(new URL('../../../../services/ml/tests/fixtures/eta_parity.json', import.meta.url), 'utf8'),
    ) as { rows: (EtaItem & { expectedSec: number })[] };
    expect(fixture.rows).toHaveLength(100);
    for (const r of fixture.rows) expect(Math.abs(baselineEtaSec(r) - r.expectedSec)).toBeLessThanOrEqual(1);
  });

  it('seasonal naive: yesterday, else last week, else 0', () => {
    const out = seasonalNaive(
      '2026-12-08T09:59:00Z',
      [
        { zoneId: 'a', bucketStart: '2026-12-07T10:00:00Z', orders: 5 },
        { zoneId: 'a', bucketStart: '2026-12-01T10:15:00Z', orders: 3 },
      ],
      3,
    );
    expect(out.map((p) => p.orders)).toEqual([5, 3, 0]);
    expect(out[0]!.bucketStart).toBe('2026-12-08T10:00:00.000Z');
  });
});
