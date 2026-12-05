// T12: shifts, location ingestion into Redis, rejections, rate limits, history sampling.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { consumeOnce, ensureGroup } from '../../src/events/consumer.ts';
import { historySamplerHandler } from '../../src/modules/riders/history-sampler.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { MG_ROAD, makeUser, north, type TestUser } from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;
const post = (u: TestUser, path: string, body: object = {}) =>
  request(t.app).post(api(path)).set('authorization', `Bearer ${u.token}`).send(body);
const ping = (msAgo = 1000, at = MG_ROAD, accuracyM = 10) => ({
  ...at,
  accuracyM,
  recordedAt: new Date(t.clock.now().getTime() - msAgo).toISOString(),
});

async function onShift(): Promise<TestUser> {
  const rider = await makeUser(t, 'rider');
  expect((await post(rider, '/rider/shift/start')).status).toBe(201);
  return rider;
}

describe('shifts', () => {
  it('start → IDLE in Redis and Postgres; second start → 409', async () => {
    const rider = await onShift();
    expect(await t.deps.redis.hget(keys.rider(rider.id), 'status')).toBe('IDLE');
    const { rows } = await t.deps.db.query(`SELECT live_status FROM riders WHERE id = $1`, [rider.id]);
    expect(rows[0].live_status).toBe('IDLE');
    expect((await post(rider, '/rider/shift/start')).status).toBe(409);
  });

  it('cannot end shift with active orders', async () => {
    const rider = await onShift();
    // Arrange an assigned order directly (dispatch arrives in Phase 2).
    const customer = await makeUser(t, 'customer');
    const { makeRestaurant } = await import('../helpers/factories.ts');
    const r = await makeRestaurant(t);
    await t.ownerPool.query(
      `INSERT INTO orders (id, customer_id, restaurant_id, status, items_total_paise, delivery_fee_paise, rider_payout_paise,
         pickup_location, pickup_zone_id, drop_location, drop_zone_id, drop_address_text, placed_at, updated_at, assigned_rider_id)
       SELECT gen_random_uuid(), $1, $2, 'ASSIGNED', 1, 1, 1, location, zone_id, location, zone_id, 'x', now(), now(), $3 FROM restaurants WHERE id = $2`,
      [customer.id, r.id, rider.id],
    );
    const res = await post(rider, '/rider/shift/end');
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('HAS_ACTIVE_ORDERS');
  });

  it('end shift removes the rider from the map', async () => {
    const rider = await onShift();
    await post(rider, '/rider/location', ping());
    expect((await post(rider, '/rider/shift/end')).status).toBe(200);
    expect(await t.deps.redis.zscore(keys.ridersGeo(), rider.id)).toBeNull();
  });
});

describe('shift state (T26)', () => {
  const get = (u: TestUser) => request(t.app).get(api('/rider/shift')).set('authorization', `Bearer ${u.token}`);

  it('off shift → OFFLINE; on shift → IDLE with GPS age after a ping', async () => {
    const rider = await makeUser(t, 'rider');
    expect((await get(rider)).body).toMatchObject({
      onShift: false,
      shiftId: null,
      status: 'OFFLINE',
      gpsAgeSec: null,
    });
    await post(rider, '/rider/shift/start');
    await post(rider, '/rider/location', ping(2000));
    const res = await get(rider);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ onShift: true, status: 'IDLE', activeOrders: 0, gpsAgeSec: 2 });
  });

  it('customer → 403, no token → 401', async () => {
    const customer = await makeUser(t, 'customer');
    expect((await get(customer)).status).toBe(403);
    expect((await request(t.app).get(api('/rider/shift'))).status).toBe(401);
  });
});

describe('location ingestion', () => {
  it('accepted ping updates GEO + hash in the test Redis and appends to the location stream', async () => {
    const rider = await onShift();
    expect((await post(rider, '/rider/location', ping())).status).toBe(204);
    const pos = await t.deps.redis.geopos(keys.ridersGeo(), rider.id);
    expect(Number(pos[0]![1])).toBeCloseTo(MG_ROAD.lat, 4);
    expect(await t.deps.redis.hget(keys.rider(rider.id), 'last_ping_at')).toBe(String(t.clock.now().getTime() - 1000));
    expect(await t.deps.redis.xlen(keys.stream('locations'))).toBe(1);
  });

  it('rejected ping does not change the GEO position and returns the reason', async () => {
    const rider = await onShift();
    await post(rider, '/rider/location', ping(2000));
    t.clock.advance(1100);
    const res = await post(rider, '/rider/location', ping(1000, north(MG_ROAD, 5000))); // 5 km in ~2 s
    expect(res.status).toBe(422);
    expect(res.body.error.details.reason).toBe('TELEPORT');
    const pos = await t.deps.redis.geopos(keys.ridersGeo(), rider.id);
    expect(Number(pos[0]![1])).toBeCloseTo(MG_ROAD.lat, 4);
  });

  it('ping before shift start → 409 RIDER_UNAVAILABLE', async () => {
    const rider = await makeUser(t, 'rider');
    const res = await post(rider, '/rider/location', ping());
    expect(res.status).toBe(409);
  });

  it('more than ~1 ping/s per rider → 429', async () => {
    const rider = await onShift();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      t.clock.advance(10);
      codes.push((await post(rider, '/rider/location', ping(500 - i))).status);
    }
    expect(codes.at(-1)).toBe(429);
  });

  it('batch endpoint validates pings in time order and reports rejected indexes', async () => {
    const rider = await onShift();
    const res = await post(rider, '/rider/locations/batch', {
      pings: [ping(3000), ping(1000, north(MG_ROAD, 20)), ping(2000, north(MG_ROAD, 10)), ping(1500, MG_ROAD, 500)],
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ accepted: 3, rejected: [{ index: 3, reason: 'LOW_ACCURACY' }] });
  });
});

describe('ingest cost (T35)', () => {
  it('location pings use their own limit only, not the general per-user bucket', async () => {
    const rider = await onShift(); // shift start is an ordinary request: it counts in the general bucket
    const general = () => t.deps.redis.zcard(keys.rateLimit('general', rider.id));
    const before = await general();
    expect((await post(rider, '/rider/location', ping())).status).toBe(204);
    expect(await general()).toBe(before); // the ping did not touch it
    expect(await t.deps.redis.zcard(keys.rateLimit('location', rider.id))).toBe(1);
  });

  it('Lua scripts still run after Redis forgets them (EVALSHA → NOSCRIPT → EVAL)', async () => {
    const rider = await onShift();
    await t.deps.redis.script('FLUSH');
    expect((await post(rider, '/rider/location', ping())).status).toBe(204);
    await t.deps.redis.script('FLUSH');
    expect((await post(rider, '/rider/location', ping(500))).status).toBe(204);
  });
});

describe('history sampler', () => {
  it('stores at most one row per rider per 30 s', async () => {
    const rider = await onShift();
    for (let i = 0; i < 3; i++) {
      t.clock.advance(1500);
      await post(rider, '/rider/location', ping(100, north(MG_ROAD, i * 5)));
    }
    const cfg = {
      name: 'history-sampler',
      stream: keys.stream('locations'),
      consumerId: 'c1',
      blockMs: 10,
      handler: historySamplerHandler(t.deps),
    };
    await ensureGroup(t.deps.redis, cfg.stream, cfg.name);
    await consumeOnce(t.deps.redis, cfg, t.deps.logger);
    const { rows } = await t.deps.db.query(
      `SELECT count(*)::int AS n FROM rider_location_history WHERE rider_id = $1`,
      [rider.id],
    );
    expect(rows[0].n).toBe(1);
  });
});
