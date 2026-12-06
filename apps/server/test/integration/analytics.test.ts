// T28: analytics KPIs against hand-computed fixtures (AC1), dispatch config versioning + audit + pickup by the
// next dispatch attempt (AC2), validation, alerts list.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS } from '../../src/domain/dispatch/config.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { createNotifier } from '../../src/realtime/notifier.ts';
import type { Server } from 'socket.io';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import {
  MG_ROAD,
  acceptedOrder,
  makeOnlineRider,
  makeRestaurant,
  makeUser,
  moveRider,
  north,
  type TestRestaurant,
  type TestUser,
} from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext({}, { realDispatch: true });
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;
const get = (u: TestUser, p: string) => request(t.app).get(api(p)).set('authorization', `Bearer ${u.token}`);
const at = (hhmm: string) => new Date(`2026-12-01T${hhmm}:00.000Z`);

/** Inserts an order with exact timestamps (fixture for hand-computed KPIs). */
async function fixtureOrder(
  r: TestRestaurant,
  customerId: string,
  f: {
    status: string;
    placed: string;
    promised?: string;
    assigned?: string;
    atPickup?: string;
    ready?: string;
    pickedUp?: string;
    delivered?: string;
  },
): Promise<string> {
  const id = uuidv7(at(f.placed).getTime());
  const ts = (v?: string) => (v ? at(v) : null);
  await t.deps.db.query(
    `INSERT INTO orders (id, customer_id, restaurant_id, status, items_total_paise, delivery_fee_paise, rider_payout_paise,
       pickup_location, pickup_zone_id, drop_location, drop_zone_id, drop_address_text,
       placed_at, promised_at, assigned_at, at_pickup_at, food_ready_at, picked_up_at, delivered_at, updated_at)
     SELECT $1, $2, $3, $4, 10000, 3000, 4000, location, zone_id, location, zone_id, 'x', $5, $6, $7, $8, $9, $10, $11, $5
       FROM restaurants WHERE id = $3`,
    [
      id,
      customerId,
      r.id,
      f.status,
      at(f.placed),
      ts(f.promised),
      ts(f.assigned),
      ts(f.atPickup),
      ts(f.ready),
      ts(f.pickedUp),
      ts(f.delivered),
    ],
  );
  return id;
}

async function offer(orderId: string, riderId: string, status: string, sent: string) {
  await t.deps.db.query(
    `INSERT INTO offers (id, order_id, rider_id, attempt_no, status, payout_paise, sent_at, expires_at)
     VALUES ($1, $2, $3, 1, $4, 4000, $5, $5::timestamptz + interval '20 seconds')`,
    [uuidv7(), orderId, riderId, status, at(sent)],
  );
}

async function decision(orderId: string, latencyMs: number, decided: string) {
  await t.deps.db.query(
    `INSERT INTO dispatch_decisions (id, order_id, attempt_no, strategy, decided_at, latency_ms, radius_m,
       candidates_considered, outcome, weights, model_versions, candidates)
     VALUES ($1, $2, 1, 'SMART', $3, $4, 2000, 3, 'OFFERED', '{}', '{}', '[]')`,
    [uuidv7(), orderId, at(decided), latencyMs],
  );
}

describe('analytics summary (AC1)', () => {
  it('matches hand-computed KPIs for a fixture window, and the zone filter', async () => {
    const ops = await makeUser(t, 'ops');
    const customer = await makeUser(t, 'customer');
    const r1 = await makeRestaurant(t);
    const r2 = await makeRestaurant(t, { location: north(MG_ROAD, 3000) });
    const riderA = await makeUser(t, 'rider');
    const riderB = await makeUser(t, 'rider');
    // o1 on time: 30 min door-to-door, rider waited 5 min for food, food waited 3 min for the rider.
    const o1 = await fixtureOrder(r1, customer.id, {
      status: 'DELIVERED',
      placed: '10:00',
      promised: '10:35',
      assigned: '10:02',
      atPickup: '10:10',
      ready: '10:15',
      pickedUp: '10:18',
      delivered: '10:30',
    });
    // o2 late (zone 2): 50 min, food ready before the rider arrived (rider wait 0), food waited 4 min.
    const o2 = await fixtureOrder(r2, customer.id, {
      status: 'DELIVERED',
      placed: '10:00',
      promised: '10:40',
      assigned: '10:03',
      atPickup: '10:12',
      ready: '10:10',
      pickedUp: '10:14',
      delivered: '10:50',
    });
    await fixtureOrder(r1, customer.id, { status: 'CANCELLED', placed: '10:05' });
    await fixtureOrder(r1, customer.id, { status: 'DELIVERED', placed: '09:00', delivered: '09:30' }); // outside the window
    await offer(o1, riderA.id, 'DECLINED', '10:01');
    await offer(o1, riderB.id, 'ACCEPTED', '10:02');
    await offer(o2, riderA.id, 'ACCEPTED', '10:03');
    await decision(o1, 2, '10:01');
    await decision(o2, 4, '10:03');

    const res = await get(
      ops,
      `/ops/analytics/summary?from=${at('09:30').toISOString()}&to=${at('11:00').toISOString()}`,
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      orders: 3,
      delivered: 2,
      cancelled: 1,
      unassignable: 0,
      deliveryP50Sec: 2400, // percentile_cont of [1800, 3000]
      deliveryP90Sec: 2880, // 1800 + 0.9 × 1200
      latePct: 50,
      riderWaitAvgSec: 150, // (300 + 0) / 2
      foodWaitAvgSec: 210, // (180 + 240) / 2
      offerAcceptancePct: 66.7, // 2 of 3
      offersPerAssignedOrder: 1.5, // 3 offers / 2 assigned
      dispatchLatencyP50Ms: 3,
    });

    const zone = await get(
      ops,
      `/ops/analytics/summary?from=${at('09:30').toISOString()}&to=${at('11:00').toISOString()}&zoneId=${r2.zoneId}`,
    );
    expect(zone.body).toMatchObject({ orders: 1, delivered: 1, latePct: 100, deliveryP50Sec: 3000 });
  });

  it('timeseries fills every bucket (counts → 0, rates → null)', async () => {
    const ops = await makeUser(t, 'ops');
    const customer = await makeUser(t, 'customer');
    const r = await makeRestaurant(t);
    await fixtureOrder(r, customer.id, { status: 'PLACED', placed: '10:05' });
    await fixtureOrder(r, customer.id, { status: 'PLACED', placed: '10:20' });
    await fixtureOrder(r, customer.id, { status: 'PLACED', placed: '10:25' });
    const q = `from=${at('10:00').toISOString()}&to=${at('11:00').toISOString()}&bucket=15m`;
    const orders = await get(ops, `/ops/analytics/timeseries?metric=orders&${q}`);
    expect(orders.status).toBe(200);
    expect(orders.body.points.map((p: { value: number }) => p.value)).toEqual([1, 2, 0, 0]);
    const late = await get(ops, `/ops/analytics/timeseries?metric=late_pct&${q}`);
    expect(late.body.points.map((p: { value: number | null }) => p.value)).toEqual([null, null, null, null]);
  });

  it('answers are cached for 30 s; bad ranges are 400; customers 403', async () => {
    const ops = await makeUser(t, 'ops');
    const customer = await makeUser(t, 'customer');
    const r = await makeRestaurant(t);
    const q = `from=${at('10:00').toISOString()}&to=${at('11:00').toISOString()}`;
    expect((await get(ops, `/ops/analytics/summary?${q}`)).body.orders).toBe(0);
    await fixtureOrder(r, customer.id, { status: 'PLACED', placed: '10:05' });
    expect((await get(ops, `/ops/analytics/summary?${q}`)).body.orders).toBe(0); // cached
    const keysFound = await t.deps.redis.keys('de:cache:analytics:*');
    expect(await t.deps.redis.ttl(keysFound[0]!)).toBeLessThanOrEqual(30);
    expect(
      (await get(ops, `/ops/analytics/summary?from=${at('11:00').toISOString()}&to=${at('10:00').toISOString()}`))
        .status,
    ).toBe(400);
    expect((await get(ops, '/ops/analytics/timeseries?metric=nope')).status).toBe(400);
    expect((await get(customer, '/ops/analytics/summary')).status).toBe(403);
  });
});

describe('dispatch config (AC2)', () => {
  const put = (u: TestUser, body: object) =>
    request(t.app).put(api('/ops/config/dispatch')).set('authorization', `Bearer ${u.token}`).send(body);

  it('config > PUT creates new version, audited; worker picks it up within 10 s (next dispatch attempt)', async () => {
    const ops = await makeUser(t, 'ops');
    const before = await get(ops, '/ops/config/dispatch');
    expect(before.status).toBe(200);
    const res = await put(ops, {
      strategy: 'NEAREST',
      weights: { ...DEFAULT_WEIGHTS, eta: 0.6 },
      reason: 'A/B test: nearest-first at lunch',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      version: before.body.version + 1,
      strategy: 'NEAREST',
      reason: 'A/B test: nearest-first at lunch',
    });
    expect(res.body.weights.eta).toBe(0.6);
    const audit = await t.deps.db.query(`SELECT action, reason, details FROM audit_log WHERE actor_user_id = $1`, [
      ops.id,
    ]);
    expect(audit.rows[0]).toMatchObject({
      action: 'UPDATE_DISPATCH_CONFIG',
      reason: 'A/B test: nearest-first at lunch',
    });
    expect(audit.rows[0].details.toVersion).toBe(res.body.version);

    // The next dispatch attempt (≤ 10 s later) uses the new version.
    const r = await makeRestaurant(t);
    const rider = await makeOnlineRider(t, north(MG_ROAD, 500));
    const o = await acceptedOrder(t, r, 300);
    t.clock.set(o.dispatchAt);
    await moveRider(t, rider.id, north(MG_ROAD, 500));
    await t.runJobs();
    const d = await t.deps.db.query(`SELECT strategy, config_version FROM dispatch_decisions WHERE order_id = $1`, [
      o.orderId,
    ]);
    expect(d.rows[0]).toMatchObject({ strategy: 'NEAREST', config_version: res.body.version });
  });

  it('validation: weights outside their range, missing weights, short reason → 400; restaurant → 403', async () => {
    const ops = await makeUser(t, 'ops');
    const r = await makeRestaurant(t);
    expect(
      (await put(ops, { strategy: 'SMART', weights: { ...DEFAULT_WEIGHTS, acc: 99999 }, reason: 'too big' })).status,
    ).toBe(400);
    expect((await put(ops, { strategy: 'SMART', weights: { eta: 1 }, reason: 'missing' })).status).toBe(400);
    expect((await put(ops, { strategy: 'SMART', weights: DEFAULT_WEIGHTS, reason: 'x' })).status).toBe(400);
    expect((await put(r.owner, { strategy: 'SMART', weights: DEFAULT_WEIGHTS, reason: 'nope' })).status).toBe(403);
  });
});

describe('alerts', () => {
  it('lists alerts newest first with a cursor', async () => {
    const ops = await makeUser(t, 'ops');
    for (const [i, msg] of ['first', 'second', 'third'].entries())
      await t.deps.db.query(
        `INSERT INTO alerts (id, type, severity, message, created_at) VALUES ($1, 'RIDER_LOST', 'warn', $2, $3)`,
        [uuidv7(), msg, new Date(at('10:00').getTime() + i * 1000)],
      );
    const p1 = await get(ops, '/ops/alerts?limit=2');
    expect(p1.body.items.map((a: { message: string }) => a.message)).toEqual(['third', 'second']);
    const p2 = await get(ops, `/ops/alerts?limit=2&cursor=${p1.body.nextCursor}`);
    expect(p2.body.items.map((a: { message: string }) => a.message)).toEqual(['first']);
  });

  it('the API relays alerts created after it started to the ops room as ops:alert, once each', async () => {
    const emitted: { room: string; event: string; payload: { message: string } }[] = [];
    const io = {
      to: (room: string) => ({
        emit: (event: string, payload: { message: string }) => emitted.push({ room, event, payload }),
      }),
    } as unknown as Server;
    const notifier = createNotifier(io, t.deps);
    t.clock.advance(1000);
    await t.deps.db.query(
      `INSERT INTO alerts (id, type, severity, message, created_at) VALUES ($1, 'RIDER_LOST', 'warn', 'rider lost', $2)`,
      [uuidv7(), t.clock.now()],
    );
    expect(await notifier.alertsTick()).toBe(1);
    expect(await notifier.alertsTick()).toBe(0);
    expect(emitted).toEqual([
      { room: 'ops', event: 'ops:alert', payload: expect.objectContaining({ message: 'rider lost' }) },
    ]);
  });

  it('regression: E020 with two API instances each alert is emitted once (review R3 #2)', async () => {
    const emitted: string[] = [];
    const io = {
      to: () => ({ emit: (_event: string, payload: { message: string }) => emitted.push(payload.message) }),
    } as unknown as Server;
    const [a, b] = [createNotifier(io, t.deps), createNotifier(io, t.deps)];
    t.clock.advance(1000);
    for (const msg of ['one', 'two'])
      await t.deps.db.query(
        `INSERT INTO alerts (id, type, severity, message, created_at) VALUES ($1, 'RIDER_LOST', 'warn', $2, $3)`,
        [uuidv7(), msg, t.clock.now()],
      );
    await Promise.all([a.alertsTick(), b.alertsTick()]);
    expect(emitted.sort()).toEqual(['one', 'two']);
  });
});
