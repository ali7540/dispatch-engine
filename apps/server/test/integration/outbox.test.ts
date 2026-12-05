// T11: outbox relay → Redis Streams, and the consumer framework (dedupe, retries, DLQ).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { consumeOnce, ensureGroup, type StreamMessage } from '../../src/events/consumer.ts';
import { insertEvent } from '../../src/events/outbox.ts';
import { relayOnce } from '../../src/events/relay.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const newEvent = (aggregateId = uuidv7()) =>
  insertEvent(t.deps.db, {
    aggregateType: 'order',
    aggregateId,
    type: 'order.placed',
    payload: { n: 1 },
    at: t.clock.now(),
  });

describe('outbox relay', () => {
  it('publishes each event exactly once to the right stream and sets published_at', async () => {
    const id1 = await newEvent();
    const id2 = await newEvent();
    expect(await relayOnce(t.deps)).toBe(2);
    expect(await relayOnce(t.deps)).toBe(0); // nothing left
    const entries = await t.deps.redis.xrange(keys.stream('orders'), '-', '+');
    expect(entries.map(([, f]) => f[f.indexOf('id') + 1])).toEqual([id1, id2]);
    const { rows } = await t.deps.db.query(`SELECT count(*)::int AS n FROM order_events WHERE published_at IS NULL`);
    expect(rows[0].n).toBe(0);
  });

  it('crash after XADD before marking published → re-published, consumer still processes once', async () => {
    await newEvent();
    await relayOnce(t.deps);
    await t.deps.db.query(`UPDATE order_events SET published_at = NULL`); // simulate crash before commit
    await relayOnce(t.deps);
    expect(await t.deps.redis.xlen(keys.stream('orders'))).toBe(2); // duplicate on the stream

    const seen: string[] = [];
    const cfg = {
      name: 'test-consumer',
      stream: keys.stream('orders'),
      consumerId: 'c1',
      blockMs: 10,
      handler: async (m: StreamMessage) => void seen.push(m.eventId),
    };
    await ensureGroup(t.deps.redis, cfg.stream, cfg.name);
    await consumeOnce(t.deps.redis, cfg, t.deps.logger);
    expect(seen).toHaveLength(1);
  });
});

describe('event ordering', () => {
  it('regression: E005 timeline keeps insertion order when timestamps are identical', async () => {
    const aggregateId = uuidv7();
    const types = [
      'order.placed',
      'order.accepted',
      'order.food_ready',
      'order.prep_time_changed',
      'order.cancelled',
    ] as const;
    for (const type of types) {
      await insertEvent(t.deps.db, { aggregateType: 'order', aggregateId, type, at: t.clock.now() }); // same timestamp
    }
    const { eventsFor } = await import('../../src/events/outbox.ts');
    expect((await eventsFor(t.deps.db, aggregateId)).map((e) => e.type)).toEqual([...types]);
    await relayOnce(t.deps);
    const published = await t.deps.redis.xrange(keys.stream('orders'), '-', '+');
    expect(published.map(([, f]) => f[f.indexOf('type') + 1])).toEqual([...types]);
  });
});

describe('stream consumer', () => {
  it('same event delivered twice is processed once (dedupe)', async () => {
    const stream = keys.stream('orders');
    await t.deps.redis.xadd(stream, '*', 'id', 'evt-1', 'type', 'x');
    await t.deps.redis.xadd(stream, '*', 'id', 'evt-1', 'type', 'x');
    let calls = 0;
    const cfg = { name: 'dedupe', stream, consumerId: 'c1', blockMs: 10, handler: async () => void calls++ };
    await ensureGroup(t.deps.redis, stream, cfg.name);
    await consumeOnce(t.deps.redis, cfg, t.deps.logger);
    expect(calls).toBe(1);
  });

  it('handler throwing 5 times moves the message to the DLQ', async () => {
    const stream = keys.stream('orders');
    await t.deps.redis.xadd(stream, '*', 'id', 'evt-bad', 'type', 'x');
    let calls = 0;
    const cfg = {
      name: 'failing',
      stream,
      consumerId: 'c1',
      blockMs: 10,
      maxAttempts: 5,
      handler: async () => {
        calls++;
        throw new Error('nope');
      },
    };
    await ensureGroup(t.deps.redis, stream, cfg.name);
    for (let i = 0; i < 7; i++) await consumeOnce(t.deps.redis, cfg, t.deps.logger);
    expect(calls).toBe(5);
    expect(await t.deps.redis.xlen(keys.stream('dlq'))).toBe(1);
    const pending = (await t.deps.redis.xpending(stream, cfg.name)) as [number, ...unknown[]];
    expect(pending[0]).toBe(0);
  });
});
