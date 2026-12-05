// Prometheus metrics. One registry per app instance (keeps tests isolated).
// Required metric list: .claude/rules/backend.md → Observability. More are added per phase.
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export interface Metrics {
  registry: Registry;
  httpDuration: Histogram<'method' | 'route' | 'status'>;
  locationPings: Counter<'outcome' | 'reason'>;
  outboxPublished: Counter;
  consumerFailures: Counter<'consumer'>;
  dispatchDecision: Histogram<'strategy' | 'outcome'>;
  dispatchCandidates: Histogram;
  offers: Counter<'outcome'>;
  riderStateRepairs: Counter;
  socketEmits: Counter<'event'>;
  mlCallDuration: Histogram<'endpoint' | 'outcome'>;
  mlFallbacks: Counter<'endpoint' | 'reason'>;
  copilotRequests: Counter<'outcome'>;
  copilotLatency: Histogram;
  copilotGroundingFailures: Counter;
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
    dispatchDecision: new Histogram({
      name: 'dispatch_decision_duration_seconds',
      help: 'Time to search, score and reserve a rider for one dispatch attempt',
      labelNames: ['strategy', 'outcome'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1],
      registers: [registry],
    }),
    dispatchCandidates: new Histogram({
      name: 'dispatch_candidates_evaluated',
      help: 'Eligible candidates scored per dispatch attempt',
      buckets: [0, 1, 3, 5, 10, 20, 50],
      registers: [registry],
    }),
    offers: new Counter({
      name: 'dispatch_offers_total',
      help: 'Offers by outcome (sent, accepted, declined, expired, cancelled)',
      labelNames: ['outcome'],
      registers: [registry],
    }),
    riderStateRepairs: new Counter({
      name: 'rider_state_repairs_total',
      help: 'Riders whose Redis live state disagreed with Postgres twice in a row and was rebuilt (R2 finding 2)',
      registers: [registry],
    }),
    socketEmits: new Counter({
      name: 'socket_emits_total',
      help: 'Socket.IO events emitted by type',
      labelNames: ['event'],
      registers: [registry],
    }),
    mlCallDuration: new Histogram({
      name: 'ml_call_duration_seconds',
      help: 'ML service calls by endpoint and outcome (ok, error, timeout) — ML_PIPELINE §6',
      labelNames: ['endpoint', 'outcome'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5],
      registers: [registry],
    }),
    mlFallbacks: new Counter({
      name: 'ml_fallback_total',
      help: 'Predictions answered by the heuristic instead of the ML service, by reason',
      labelNames: ['endpoint', 'reason'],
      registers: [registry],
    }),
    copilotRequests: new Counter({
      name: 'copilot_requests_total',
      help: 'Copilot turns by outcome (ok, ungrounded, rate_limited, budget, unavailable, error) — LLM_COPILOT §4',
      labelNames: ['outcome'],
      registers: [registry],
    }),
    copilotLatency: new Histogram({
      name: 'copilot_latency_seconds',
      help: 'Copilot turn latency (all LLM and tool calls)',
      buckets: [0.5, 1, 2, 4, 8, 15, 30],
      registers: [registry],
    }),
    copilotGroundingFailures: new Counter({
      name: 'copilot_grounding_failures_total',
      help: 'Answers that contained ids/numbers not present in the tool results',
      registers: [registry],
    }),
  };
}
