// Creates the REAL dependencies from settings (used by entrypoints). Tests use test/helpers/deps.ts instead.
import { createLogger } from './config/logger.ts';
import { loadSettings, type Settings } from './config/settings.ts';
import { OpenAiCompatibleLlmClient } from './clients/llm/openai-compatible.ts';
import { baselineMlClient } from './clients/ml/baseline-ml-client.ts';
import { HttpMlClient } from './clients/ml/http-ml-client.ts';
import { createPool } from './db/pool.ts';
import type { AppDeps } from './deps.ts';
import { JobScheduler } from './jobs/scheduler.ts';
import { systemClock, systemRng } from './lib/clock.ts';
import { createMetrics } from './lib/metrics.ts';
import { createDispatchEngine, type DispatchEngine } from './modules/dispatch/engine.ts';
import { createDispatchScheduler } from './modules/dispatch/scheduler.ts';
import { createRedis } from './redis/client.ts';

export function createRealDeps(settings: Settings = loadSettings()): AppDeps {
  const logger = createLogger(settings.logLevel, settings.nodeEnv === 'development');
  const db = createPool(settings.databaseUrl, settings.dbPoolMax);
  db.on('error', (err) => logger.error({ err }, 'postgres idle client error'));
  const redis = createRedis(settings.redisUrl);
  redis.on('error', (err) => logger.error({ err }, 'redis error'));
  const jobs = new JobScheduler(redis, systemClock, logger);
  const metrics = createMetrics();
  const ml =
    settings.mlServiceUrl && settings.mlServiceToken
      ? new HttpMlClient({
          baseUrl: settings.mlServiceUrl,
          token: settings.mlServiceToken,
          timeoutMs: settings.mlTimeoutMs,
          clock: systemClock,
          metrics,
          logger,
        })
      : baselineMlClient;
  const deps: AppDeps = {
    settings,
    db,
    redis,
    clock: systemClock,
    rng: systemRng,
    logger,
    metrics,
    jobs,
    dispatchScheduler: createDispatchScheduler(jobs, () => engineFor(deps)),
    ml,
    copilotDb: settings.databaseUrlCopilotRo ? createPool(settings.databaseUrlCopilotRo, 5) : null,
    llm:
      settings.copilotEnabled && settings.llmApiKey && settings.llmModel
        ? new OpenAiCompatibleLlmClient({
            baseUrl: settings.llmBaseUrl,
            apiKey: settings.llmApiKey,
            model: settings.llmModel,
            timeoutMs: settings.llmTimeoutMs,
          })
        : null,
  };
  return deps;
}

/** One dispatch engine per deps object (created lazily to avoid a construction cycle). */
const engines = new WeakMap<AppDeps, DispatchEngine>();
export function engineFor(deps: AppDeps): DispatchEngine {
  let e = engines.get(deps);
  if (!e) {
    e = createDispatchEngine(deps);
    engines.set(deps, e);
  }
  return e;
}

export async function closeDeps(deps: AppDeps): Promise<void> {
  await Promise.allSettled([deps.db.end(), deps.redis.quit(), deps.copilotDb?.end()]);
}
