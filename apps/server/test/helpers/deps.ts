// Test dependency container: real test Postgres + Redis db 15, fixed clock, seeded RNG, silent logs.
// Usage in an integration test file:
//   const t = await createTestContext();   // in beforeAll
//   beforeEach(() => t.reset());
//   afterAll(() => t.close());
//   await request(t.app).get('/healthz')
import { FakeMlClient } from '../../src/clients/ml/fake-ml-client.ts';
import type { Express } from 'express';
import type { Pool } from 'pg';
import { buildApp } from '../../src/app.ts';
import { silentLogger } from '../../src/config/logger.ts';
import { loadSettings, type Settings } from '../../src/config/settings.ts';
import { createPool } from '../../src/db/pool.ts';
import type { AppDeps } from '../../src/deps.ts';
import { FixedClock, SeededRng } from '../../src/lib/clock.ts';
import { createMetrics } from '../../src/lib/metrics.ts';
import { RecordingDispatchScheduler } from '../../src/modules/orders/dispatch-scheduler.ts';
import { JobScheduler } from '../../src/jobs/scheduler.ts';
import { createDispatchScheduler } from '../../src/modules/dispatch/scheduler.ts';
import { engineFor } from '../../src/bootstrap.ts';
import { jobHandlers } from '../../src/worker.ts';
import { createRedis, flushTestDb } from '../../src/redis/client.ts';

export const TEST_NOW = '2026-12-01T12:00:00.000Z';

/** Every table that tests may write to, truncated between tests (children first not needed with CASCADE). */
export const ALL_TABLES = [
  'users',
  'refresh_tokens',
  'zones',
  'restaurants',
  'menu_items',
  'riders',
  'rider_shifts',
  'orders',
  'order_items',
  'dispatch_config',
  'dispatch_decisions',
  'offers',
  'order_events',
  'rider_location_history',
  'idempotency_keys',
  'audit_log',
  'alerts',
  'demand_forecasts',
  'eta_predictions',
  'sim_runs',
  'copilot_conversations',
  'copilot_messages',
];

export interface TestContext {
  deps: AppDeps;
  /** Run every delayed job that is due at the (fixed) clock time — instead of waiting for real timers. */
  runJobs(): Promise<number>;
  app: Express;
  clock: FixedClock;
  scheduler: RecordingDispatchScheduler;
  /** Owner-role pool for truncating and arranging data the app role can't touch. */
  ownerPool: Pool;
  reset(): Promise<void>;
  close(): Promise<void>;
}

/**
 * @param opts.realDispatch use the real dispatch scheduler/engine (Phase 2 tests). Default: a recording
 *   scheduler, so order-lifecycle tests can assert what would be scheduled without dispatching.
 */
export async function createTestContext(
  overrides: Partial<AppDeps> = {},
  opts: { realDispatch?: boolean } = {},
): Promise<TestContext> {
  const settings: Settings = loadSettings(process.env); // vitest injects .env.test
  const clock = new FixedClock(TEST_NOW);
  const scheduler = new RecordingDispatchScheduler();
  const redis = createRedis(settings.redisUrl);
  const jobs = new JobScheduler(redis, clock, silentLogger);
  const deps: AppDeps = {
    settings,
    db: createPool(settings.databaseUrl, 5),
    redis,
    clock,
    rng: new SeededRng(42),
    logger: silentLogger,
    metrics: createMetrics(false),
    jobs,
    dispatchScheduler: scheduler,
    ml: new FakeMlClient(),
    copilotDb: settings.databaseUrlCopilotRo ? createPool(settings.databaseUrlCopilotRo, 2) : null,
    llm: null,
    ...overrides,
  };
  if (opts.realDispatch) deps.dispatchScheduler = createDispatchScheduler(jobs, () => engineFor(deps));
  const ownerPool = createPool(settings.databaseUrlMigrate, 2);
  const ctx: TestContext = {
    deps,
    app: buildApp(deps),
    runJobs: () => deps.jobs.runDue(jobHandlers(deps)),
    clock,
    scheduler,
    ownerPool,
    async reset() {
      await ownerPool.query(`TRUNCATE ${ALL_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
      await flushTestDb(deps.redis);
      clock.set(TEST_NOW);
      scheduler.scheduled.length = 0;
      scheduler.cancelled.length = 0;
    },
    async close() {
      await Promise.allSettled([deps.db.end(), deps.redis.quit(), ownerPool.end(), deps.copilotDb?.end()]);
    },
  };
  return ctx;
}
