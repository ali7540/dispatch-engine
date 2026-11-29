// Creates the REAL dependencies from settings (used by entrypoints). Tests use test/helpers/deps.ts instead.
import { createLogger } from './config/logger.ts';
import { loadSettings, type Settings } from './config/settings.ts';
import { createPool } from './db/pool.ts';
import type { AppDeps } from './deps.ts';
import { systemClock, systemRng } from './lib/clock.ts';
import { createMetrics } from './lib/metrics.ts';
import { noopDispatchScheduler } from './modules/orders/dispatch-scheduler.ts';
import { createRedis } from './redis/client.ts';

export function createRealDeps(settings: Settings = loadSettings()): AppDeps {
  const logger = createLogger(settings.logLevel, settings.nodeEnv === 'development');
  const db = createPool(settings.databaseUrl, settings.dbPoolMax);
  db.on('error', (err) => logger.error({ err }, 'postgres idle client error'));
  const redis = createRedis(settings.redisUrl);
  redis.on('error', (err) => logger.error({ err }, 'redis error'));
  return {
    settings,
    db,
    redis,
    clock: systemClock,
    rng: systemRng,
    logger,
    metrics: createMetrics(),
    dispatchScheduler: noopDispatchScheduler, // replaced in T15
  };
}

export async function closeDeps(deps: AppDeps): Promise<void> {
  await Promise.allSettled([deps.db.end(), deps.redis.quit()]);
}
