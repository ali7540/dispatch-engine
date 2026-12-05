// T14: Lua-backed rider reservation (INV-2) and Postgres → Redis rebuild.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  completeTask,
  confirmRider,
  rebuildRiderState,
  releaseRider,
  reserveRider,
} from '../../src/modules/riders/live-ops.ts';
import { setOnShift } from '../../src/modules/riders/live-state.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { makeUser } from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const now = () => t.clock.now().getTime();

async function idleRider(): Promise<string> {
  const r = await makeUser(t, 'rider');
  await setOnShift(t.deps.redis, r.id, uuidv7(), 2, now());
  await t.deps.redis.hset(keys.rider(r.id), { lat: 12.97, lng: 77.6, last_ping_at: now() - 1000 });
  return r.id;
}

describe('rider reservation (Lua)', () => {
  it('invariant: INV-2 50 parallel reserve calls for one IDLE rider → exactly 1 success', async () => {
    const riderId = await idleRider();
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => reserveRider(t.deps.redis, riderId, `offer-${i}`, 20, now())),
    );
    expect(results.filter((r) => r === 'OK')).toHaveLength(1);
    expect(await t.deps.redis.hget(keys.rider(riderId), 'status')).toBe('RESERVED');
  });

  it('release with the wrong offer id is a no-op', async () => {
    const riderId = await idleRider();
    await reserveRider(t.deps.redis, riderId, 'mine', 20, now());
    expect(await releaseRider(t.deps.redis, riderId, 'someone-else')).toBe(false);
    expect(await t.deps.redis.hget(keys.rider(riderId), 'pending_offer_id')).toBe('mine');
    expect(await releaseRider(t.deps.redis, riderId, 'mine')).toBe(true);
    expect(await t.deps.redis.hget(keys.rider(riderId), 'status')).toBe('IDLE');
  });

  it('reservation key expires after its TTL and the rider becomes reservable again', async () => {
    const riderId = await idleRider();
    await reserveRider(t.deps.redis, riderId, 'crashed-worker-offer', 20, now());
    await t.deps.redis.pexpire(keys.riderReservation(riderId), 1); // simulate the TTL passing
    await new Promise((r) => setTimeout(r, 20));
    expect(await reserveRider(t.deps.redis, riderId, 'fresh', 20, now())).toBe('OK');
  });

  it('stale GPS cannot be reserved; capacity is respected; confirm/complete count orders', async () => {
    const riderId = await idleRider();
    await t.deps.redis.hset(keys.rider(riderId), 'last_ping_at', now() - 31_000);
    expect(await reserveRider(t.deps.redis, riderId, 'o1', 20, now())).toBe('STALE_GPS');
    await t.deps.redis.hset(keys.rider(riderId), 'last_ping_at', now());
    expect(await reserveRider(t.deps.redis, riderId, 'o1', 20, now())).toBe('OK');
    expect(await confirmRider(t.deps.redis, riderId, 'o1')).toBe(1);
    expect(await reserveRider(t.deps.redis, riderId, 'o2', 20, now())).toBe('OK');
    expect(await confirmRider(t.deps.redis, riderId, 'o2')).toBe(2);
    expect(await reserveRider(t.deps.redis, riderId, 'o3', 20, now())).toBe('AT_CAPACITY');
    expect(await confirmRider(t.deps.redis, riderId, 'not-held')).toBeNull();
    expect(await completeTask(t.deps.redis, riderId, now())).toBe(1);
    expect(await completeTask(t.deps.redis, riderId, now())).toBe(0);
    expect(await t.deps.redis.hget(keys.rider(riderId), 'status')).toBe('IDLE');
  });
});

describe('rebuildRiderState', () => {
  it('flushing Redis then rebuilding restores status and shift from Postgres', async () => {
    const r = await makeUser(t, 'rider');
    const shiftId = uuidv7();
    await t.deps.db.query(`INSERT INTO rider_shifts (id, rider_id, started_at) VALUES ($1, $2, now())`, [
      shiftId,
      r.id,
    ]);
    await t.deps.db.query(`UPDATE riders SET live_status = 'IDLE' WHERE id = $1`, [r.id]);
    await t.deps.redis.flushdb();
    expect(await rebuildRiderState(t.deps.db, t.deps.redis, now())).toBe(1);
    const h = await t.deps.redis.hgetall(keys.rider(r.id));
    expect(h).toMatchObject({ status: 'IDLE', shift_id: shiftId, active_orders: '0' });
  });
});
