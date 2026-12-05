// Dependency container. buildApp()/buildWorker() receive everything they need from here, so tests
// can swap any piece (fixed clock, test DB, fake clients) — docs/TESTING.md §3.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { MlClient } from './clients/ml/types.ts';
import type { Logger } from './config/logger.ts';
import type { Settings } from './config/settings.ts';
import type { JobScheduler } from './jobs/scheduler.ts';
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
  /** Durable delayed jobs (dispatch timers, offer expiry) — ADR-0013. */
  jobs: JobScheduler;
  /** Called by the order lifecycle (accept → schedule dispatch, cancel → withdraw). */
  dispatchScheduler: DispatchScheduler;
  /** ML service client (ETA, demand). Never throws; falls back to the baselines (ADR-0008). */
  ml: MlClient;
}
