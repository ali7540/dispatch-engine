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
import { createReconciler } from '../../src/jobs/reconciler.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { makeRestaurant, makeUser } from '../helpers/factories.ts';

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

describe('reconciler (R2 finding 2)', () => {
  it('reconciler repairs active_orders after a simulated crash, but only after two checks', async () => {
    const riderId = await idleRider();
    await t.deps.db.query(`INSERT INTO rider_shifts (id, rider_id, started_at) VALUES ($1, $2, $3)`, [
      uuidv7(),
      riderId,
      t.clock.now(),
    ]);
    // Postgres says the rider carries an order; Redis never heard (crash between commit and confirmRider).
    const customer = await makeUser(t, 'customer');
    const r = await makeRestaurant(t);
    await t.ownerPool.query(
      `INSERT INTO orders (id, customer_id, restaurant_id, status, items_total_paise, delivery_fee_paise, rider_payout_paise,
         pickup_location, pickup_zone_id, drop_location, drop_zone_id, drop_address_text, placed_at, updated_at, assigned_rider_id)
       SELECT gen_random_uuid(), $1, $2, 'ASSIGNED', 1, 1, 1, location, zone_id, location, zone_id, 'x', now(), now(), $3
         FROM restaurants WHERE id = $2`,
      [customer.id, r.id, riderId],
    );
    const reconcile = createReconciler(t.deps);
    expect(await reconcile()).toEqual([]); // first sighting: could be an in-flight dispatch, wait
    expect(await t.deps.redis.hget(keys.rider(riderId), 'active_orders')).toBe('0');
    expect(await reconcile()).toEqual([riderId]); // still wrong a check later: rebuild
    expect(await t.deps.redis.hmget(keys.rider(riderId), 'status', 'active_orders')).toEqual(['BUSY', '1']);
    expect(await reconcile()).toEqual([]); // consistent now
  });

  it('a one-off mismatch that resolves itself is never rebuilt', async () => {
    const riderId = await idleRider();
    await t.deps.db.query(`INSERT INTO rider_shifts (id, rider_id, started_at) VALUES ($1, $2, $3)`, [
      uuidv7(),
      riderId,
      t.clock.now(),
    ]);
    const reconcile = createReconciler(t.deps);
    await t.deps.redis.hset(keys.rider(riderId), { pending_offer_id: 'in-flight', status: 'RESERVED' });
    expect(await reconcile()).toEqual([]);
    await t.deps.redis.hset(keys.rider(riderId), { pending_offer_id: '', status: 'IDLE' });
    expect(await reconcile()).toEqual([]);
  });
});
