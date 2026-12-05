// Outbox relay (ADR-0004): moves committed events from order_events to Redis Streams.
// Safe to crash at any point: an event is marked published only AFTER XADD succeeds, so the worst
// case is publishing twice — consumers dedupe by event id (consumer.ts).
import { STREAM_FOR_AGGREGATE } from '@de/shared';
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { Logger } from '../config/logger.ts';
import type { Clock } from '../lib/clock.ts';
import type { Metrics } from '../lib/metrics.ts';
import { EVENT_STREAM_MAXLEN } from '../redis/keys.ts';
import { mapEvent } from './outbox.ts';

export interface RelayDeps {
  db: Pool;
  redis: Redis;
  clock: Clock;
  logger: Logger;
  metrics: Metrics;
}

/** Publish up to `batch` unpublished events. Returns how many were published. */
export async function relayOnce(deps: RelayDeps, batch = 500): Promise<number> {
  // FOR UPDATE SKIP LOCKED lets several worker processes relay in parallel without double work.
  const client = await deps.db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, aggregate_type, aggregate_id, type, payload, actor_user_id, request_id, created_at
         FROM order_events WHERE published_at IS NULL
        ORDER BY seq LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [batch],
    );
    if (rows.length === 0) {
      await client.query('COMMIT');
      return 0;
    }
    const events = rows.map(mapEvent);
    const pipe = deps.redis.pipeline();
    for (const e of events) {
      pipe.xadd(
        STREAM_FOR_AGGREGATE[e.aggregateType],
        'MAXLEN',
        '~',
        EVENT_STREAM_MAXLEN,
        '*',
        'id',
        e.id,
        'type',
        e.type,
        'aggregateId',
        e.aggregateId,
        'payload',
        JSON.stringify(e.payload),
        'requestId',
        e.requestId ?? '',
        'at',
        e.createdAt.toISOString(),
      );
    }
    const results = await pipe.exec();
    const failed = results?.find(([err]) => err);
    if (failed) throw failed[0];
    await client.query(`UPDATE order_events SET published_at = $2 WHERE id = ANY($1::uuid[])`, [
      events.map((e) => e.id),
      deps.clock.now(),
    ]);
    await client.query('COMMIT');
    deps.metrics.outboxPublished.inc(events.length);
    return events.length;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Poll loop used by the worker. Returns a stop() function for graceful shutdown. */
export function startRelayLoop(deps: RelayDeps, intervalMs = 100): () => Promise<void> {
  let running = true;
  const loop = (async () => {
    while (running) {
      try {
        const n = await relayOnce(deps);
        if (n === 0) await new Promise((r) => setTimeout(r, intervalMs));
      } catch (err) {
        deps.logger.error({ err }, 'outbox relay failed; retrying');
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  })();
  return async () => {
    running = false;
    await loop;
  };
}
