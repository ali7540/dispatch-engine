// Builds the background worker from injected deps: outbox relay + stream consumers.
// Phase 2 adds BullMQ processors (dispatch trigger, offer expiry, sweeper) and socket notifiers.
import { hostname } from 'node:os';
import type { AppDeps } from './deps.ts';
import { startConsumer } from './events/consumer.ts';
import { startRelayLoop } from './events/relay.ts';
import { historySamplerHandler } from './modules/riders/history-sampler.ts';
import { keys } from './redis/keys.ts';

export interface Worker {
  stop(): Promise<void>;
}

export function buildWorker(deps: AppDeps): Worker {
  const consumerId = `${hostname()}-${process.pid}`;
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
  ];
  deps.logger.info({ consumerId }, 'worker started');
  return {
    async stop() {
      await Promise.all(stops.map((s) => s()));
    },
  };
}
