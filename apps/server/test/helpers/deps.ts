// Test dependency container: real test Postgres + Redis db 15, fixed clock, seeded RNG, silent logs.
// Usage in an integration test file:
//   const t = await createTestContext();   // in beforeAll
//   beforeEach(() => t.reset());
//   afterAll(() => t.close());
//   await request(t.app).get('/healthz')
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
];

export interface TestContext {
  deps: AppDeps;
  app: Express;
  clock: FixedClock;
  scheduler: RecordingDispatchScheduler;
  /** Owner-role pool for truncating and arranging data the app role can't touch. */
  ownerPool: Pool;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function createTestContext(overrides: Partial<AppDeps> = {}): Promise<TestContext> {
  const settings: Settings = loadSettings(process.env); // vitest injects .env.test
  const clock = new FixedClock(TEST_NOW);
  const scheduler = new RecordingDispatchScheduler();
  const deps: AppDeps = {
    settings,
    db: createPool(settings.databaseUrl, 5),
    redis: createRedis(settings.redisUrl),
    clock,
    rng: new SeededRng(42),
    logger: silentLogger,
    metrics: createMetrics(false),
    dispatchScheduler: scheduler,
    ...overrides,
  };
  const ownerPool = createPool(settings.databaseUrlMigrate, 2);
  const ctx: TestContext = {
    deps,
    app: buildApp(deps),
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
      await Promise.allSettled([deps.db.end(), deps.redis.quit(), ownerPool.end()]);
    },
  };
  return ctx;
}
