// Prometheus metrics. One registry per app instance (keeps tests isolated).
// Required metric list: .claude/rules/backend.md → Observability. More are added per phase.
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export interface Metrics {
  registry: Registry;
  httpDuration: Histogram<'method' | 'route' | 'status'>;
  locationPings: Counter<'outcome' | 'reason'>;
  outboxPublished: Counter;
  consumerFailures: Counter<'consumer'>;
}

export function createMetrics(collectDefaults = true): Metrics {
  const registry = new Registry();
  if (collectDefaults) collectDefaultMetrics({ register: registry });
  return {
    registry,
    httpDuration: new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request latency by route',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.5, 1, 2],
      registers: [registry],
    }),
    locationPings: new Counter({
      name: 'location_pings_total',
      help: 'Rider location pings by outcome (accepted/rejected) and rejection reason',
      labelNames: ['outcome', 'reason'],
      registers: [registry],
    }),
    outboxPublished: new Counter({
      name: 'outbox_events_published_total',
      help: 'Outbox events published to Redis Streams',
      registers: [registry],
    }),
    consumerFailures: new Counter({
      name: 'stream_consumer_failures_total',
      help: 'Stream consumer handler failures',
      labelNames: ['consumer'],
      registers: [registry],
    }),
  };
}
