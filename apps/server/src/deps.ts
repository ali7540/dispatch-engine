// Dependency container. buildApp()/buildWorker() receive everything they need from here, so tests
// can swap any piece (fixed clock, test DB, fake clients) — docs/TESTING.md §3.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { Logger } from './config/logger.ts';
import type { Settings } from './config/settings.ts';
import type { Clock, Rng } from './lib/clock.ts';
import type { Metrics } from './lib/metrics.ts';
import type { DispatchScheduler } from './modules/orders/dispatch-scheduler.ts';

export interface AppDeps {
  settings: Settings;
  db: Pool;
  redis: Redis;
  clock: Clock;
  rng: Rng;
  logger: Logger;
  metrics: Metrics;
  /** Schedules dispatch when an order is accepted. Phase 1: no-op; real BullMQ version in T15. */
  dispatchScheduler: DispatchScheduler;
}
