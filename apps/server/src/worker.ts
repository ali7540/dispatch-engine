// Builds the background worker: outbox relay, stream consumers, delayed jobs and the staleness sweeper.
import { hostname } from 'node:os';
import { engineFor } from './bootstrap.ts';
import type { AppDeps } from './deps.ts';
import { startConsumer } from './events/consumer.ts';
import { startRelayLoop } from './events/relay.ts';
import { RECONCILE_INTERVAL_MS, createReconciler } from './jobs/reconciler.ts';
import { ML_REFRESH_MS, createDemandService } from './modules/demand/service.ts';
import { sweepStaleRiders } from './jobs/sweeper.ts';
import { historySamplerHandler } from './modules/riders/history-sampler.ts';
import { keys } from './redis/keys.ts';
import { runOncePerPeriod } from './redis/lock.ts';

export const SWEEP_INTERVAL_MS = 10_000;

export interface Worker {
  stop(): Promise<void>;
}

/** Job handlers, exported so tests can run due jobs deterministically with a fixed clock. */
export function jobHandlers(deps: AppDeps) {
  const engine = engineFor(deps);
  return {
    'dispatch-trigger': async (job: { data: Record<string, unknown> }) => engine.trigger(String(job.data['orderId'])),
    'dispatch-attempt': async (job: { data: Record<string, unknown> }) => {
      await engine.attempt(String(job.data['orderId']), { autoRetry: job.data['autoRetry'] === true });
    },
    'offer-expiry': async (job: { data: Record<string, unknown> }) => engine.expire(String(job.data['offerId'])),
  };
}

export function buildWorker(deps: AppDeps): Worker {
  const consumerId = `${hostname()}-${process.pid}`;
  const engine = engineFor(deps);
  const stopJobs = deps.jobs.start(jobHandlers(deps));
  // Periodic jobs run once per period across all worker instances (review R2 #8): no duplicated alerts or repairs.
  const periodic = (job: string, periodMs: number, fn: () => Promise<unknown>, onError: (err: unknown) => void) => () =>
    void runOncePerPeriod(deps.redis, job, periodMs, fn).catch(onError);
  const sweep = setInterval(
    periodic(
      'sweeper',
      SWEEP_INTERVAL_MS,
      () => sweepStaleRiders(deps, engine),
      (err) => deps.logger.error({ err }, 'sweeper failed'),
    ),
    SWEEP_INTERVAL_MS,
  );
  const reconcile = createReconciler(deps);
  const runReconcile = periodic('reconciler', RECONCILE_INTERVAL_MS, reconcile, (err) =>
    deps.logger.error({ err }, 'reconciler failed'),
  );
  runReconcile(); // at start: repairs drift left by a crash of the previous worker
  const reconcileTimer = setInterval(runReconcile, RECONCILE_INTERVAL_MS);
  // ml-refresh (T32): demand forecasts for the ops map, every 5 min; never blocks dispatch.
  const demand = createDemandService(deps);
  const runRefresh = periodic(
    'ml-refresh',
    ML_REFRESH_MS,
    () => demand.refresh(),
    (err) => deps.logger.warn({ err }, 'ml-refresh failed'),
  );
  runRefresh();
  const refreshTimer = setInterval(runRefresh, ML_REFRESH_MS);
  const stops = [
    startRelayLoop(deps),
    startConsumer(
      deps.redis,
      {
        name: 'history-sampler',
        stream: keys.stream('locations'),
        consumerId,
        handler: historySamplerHandler(deps),
        maxAttempts: 3,
      },
      deps.logger,
      deps.metrics,
    ),
    stopJobs,
  ];
  deps.logger.info({ consumerId }, 'worker started');
  return {
    async stop() {
      clearInterval(sweep);
      clearInterval(reconcileTimer);
      clearInterval(refreshTimer);
      await Promise.all(stops.map((s) => s()));
    },
  };
}
