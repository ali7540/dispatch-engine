// Redis Streams consumer framework: consumer groups, ack-after-success, retries, dead-letter queue,
// and dedupe by event id (at-least-once delivery → idempotent handlers). See ADR-0004.
import type { Redis } from 'ioredis';
import type { Logger } from '../config/logger.ts';
import type { Metrics } from '../lib/metrics.ts';
import { keys } from '../redis/keys.ts';

export interface StreamMessage {
  streamId: string; // Redis entry id, e.g. "1733050000000-0"
  fields: Record<string, string>;
  /** Domain event id (dedupe key). Location messages use the stream id. */
  eventId: string;
}

export interface ConsumerConfig {
  name: string; // also the consumer group name, e.g. "socket-notifier"
  stream: string;
  consumerId: string; // unique per process
  handler: (msg: StreamMessage) => Promise<void>;
  maxAttempts?: number; // default 5, then → DLQ
  batch?: number;
  blockMs?: number;
  dedupeTtlSec?: number;
}

const toFields = (arr: string[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < arr.length; i += 2) out[arr[i]!] = arr[i + 1]!;
  return out;
};

export async function ensureGroup(redis: Redis, stream: string, group: string): Promise<void> {
  try {
    await redis.xgroup('CREATE', stream, group, '0', 'MKSTREAM');
  } catch (err) {
    if (!String((err as Error).message).includes('BUSYGROUP')) throw err;
  }
}

/**
 * Process one batch. Returns number of messages handled.
 * New messages first; then retry pending ones that previously failed (delivery count tracked by Redis).
 */
export async function consumeOnce(
  redis: Redis,
  cfg: ConsumerConfig,
  logger: Logger,
  metrics?: Metrics,
): Promise<number> {
  const maxAttempts = cfg.maxAttempts ?? 5;
  const batch = cfg.batch ?? 100;

  // 1) Retry pending messages (failed earlier, still un-acked) for this consumer.
  const pending = (await redis.xpending(cfg.stream, cfg.name, '-', '+', batch, cfg.consumerId)) as [
    string,
    string,
    number,
    number,
  ][];
  const retries: [string, string[]][] = [];
  for (const [id, , , deliveries] of pending) {
    const entries = (await redis.xrange(cfg.stream, id, id)) as [string, string[]][];
    if (entries[0]) {
      if (deliveries >= maxAttempts) {
        await redis.xadd(
          keys.stream('dlq'),
          'MAXLEN',
          '~',
          10_000,
          '*',
          'stream',
          cfg.stream,
          'group',
          cfg.name,
          'streamId',
          id,
          ...entries[0][1],
        );
        await redis.xack(cfg.stream, cfg.name, id);
        logger.error({ consumer: cfg.name, streamId: id }, 'message moved to DLQ after max attempts');
      } else {
        retries.push(entries[0]);
      }
    } else {
      await redis.xack(cfg.stream, cfg.name, id); // trimmed away
    }
  }
  if (retries.length) {
    // Bump delivery count by re-claiming (XCLAIM increments it).
    await redis.xclaim(cfg.stream, cfg.name, cfg.consumerId, 0, ...retries.map(([id]) => id));
  }

  // 2) Read new messages.
  const res = (await redis.xreadgroup(
    'GROUP',
    cfg.name,
    cfg.consumerId,
    'COUNT',
    batch,
    'BLOCK',
    cfg.blockMs ?? 1000,
    'STREAMS',
    cfg.stream,
    '>',
  )) as [string, [string, string[]][]][] | null;
  const fresh = res?.[0]?.[1] ?? [];

  let handled = 0;
  for (const [streamId, arr] of [...retries, ...fresh]) {
    const fields = toFields(arr);
    const eventId = fields['id'] ?? streamId;
    const dedupeKey = keys.processed(cfg.name, eventId);
    if (await redis.exists(dedupeKey)) {
      await redis.xack(cfg.stream, cfg.name, streamId); // duplicate delivery
      continue;
    }
    try {
      await cfg.handler({ streamId, fields, eventId });
      await redis.set(dedupeKey, '1', 'EX', cfg.dedupeTtlSec ?? 86_400);
      await redis.xack(cfg.stream, cfg.name, streamId);
      handled++;
    } catch (err) {
      metrics?.consumerFailures.inc({ consumer: cfg.name });
      logger.warn({ err, consumer: cfg.name, streamId }, 'consumer handler failed; will retry');
      // Not acked → stays pending → retried next round, DLQ after maxAttempts.
    }
  }
  return handled;
}

export function startConsumer(
  redis: Redis,
  cfg: ConsumerConfig,
  logger: Logger,
  metrics?: Metrics,
): () => Promise<void> {
  // XREADGROUP BLOCK blocks its connection, so each consumer gets its own Redis connection.
  const conn = redis.duplicate();
  let running = true;
  const loop = (async () => {
    await ensureGroup(conn, cfg.stream, cfg.name);
    while (running) {
      try {
        await consumeOnce(conn, cfg, logger, metrics);
      } catch (err) {
        logger.error({ err, consumer: cfg.name }, 'consumer loop error');
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  })();
  return async () => {
    running = false;
    await loop;
    await conn.quit();
  };
}
