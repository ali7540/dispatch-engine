// T17: rider task flow with geofences (INV-7), full lifecycle (INV-3), staleness sweeper, earnings.
// Also R1 finding 3: regression tests for E002 and E003.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { engineFor } from '../../src/bootstrap.ts';
import { eventsFor } from '../../src/events/outbox.ts';
import { startConsumer } from '../../src/events/consumer.ts';
import { sweepStaleRiders } from '../../src/jobs/sweeper.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { keys } from '../../src/redis/keys.ts';
import * as etaRepo from '../../src/modules/eta/repo.ts';
import * as dispatchRepo from '../../src/modules/dispatch/repo.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import {
  MG_ROAD,
  PASSWORD,
  acceptedOrder,
  makeOnlineRider,
  makeRestaurant,
  makeUser,
  moveRider,
  north,
  type TestUser,
} from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext({}, { realDispatch: true });
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;
const step = (rider: TestUser, orderId: string, path: string) =>
  request(t.app)
    .post(api(`/orders/${orderId}/${path}`))
    .set('authorization', `Bearer ${rider.token}`)
    .send({});

/** An order ASSIGNED to a rider who starts 600 m north of the restaurant. */
async function assigned() {
  const r = await makeRestaurant(t);
  const rider = await makeOnlineRider(t, north(MG_ROAD, 600));
  const o = await acceptedOrder(t, r, 300);
  t.clock.set(o.dispatchAt);
  await moveRider(t, rider.id, north(MG_ROAD, 600));
  await t.runJobs();
  const offer = (await dispatchRepo.pendingOfferForOrder(t.deps.db, o.orderId))!;
  const res = await request(t.app)
    .post(api(`/rider/offers/${offer.id}/accept`))
    .set('authorization', `Bearer ${rider.token}`)
    .set('idempotency-key', uuidv7())
    .send({});
  expect(res.status).toBe(200);
  const drop = (
    await t.deps.db.query(
      `SELECT ST_Y(drop_location::geometry) AS lat, ST_X(drop_location::geometry) AS lng FROM orders WHERE id = $1`,
      [o.orderId],
    )
  ).rows[0];
  return { ...o, r, rider, drop: { lat: drop.lat as number, lng: drop.lng as number } };
}

describe('task flow (T17)', () => {
  it('invariant: INV-7 arrived-pickup outside 150 m → 422 with distance; picked-up before food ready → 409', async () => {
    const s = await assigned();
    const far = await step(s.rider, s.orderId, 'arrived-pickup');
    expect(far.status).toBe(422);
    expect(far.body.error).toMatchObject({
      code: 'GEOFENCE_VIOLATION',
      details: { reason: 'OUTSIDE_PICKUP_GEOFENCE' },
    });
    expect(far.body.error.details.distanceM).toBeGreaterThan(590);

    await moveRider(t, s.rider.id, north(MG_ROAD, 50));
    expect((await step(s.rider, s.orderId, 'arrived-pickup')).status).toBe(200);
    const early = await step(s.rider, s.orderId, 'picked-up');
    expect(early.status).toBe(409);
    expect(early.body.error.details.reason).toBe('FOOD_NOT_READY');
  });

  it('stale GPS (> 30 s) cannot be used for a geofence check', async () => {
    const s = await assigned();
    await moveRider(t, s.rider.id, north(MG_ROAD, 10));
    t.clock.advance(31_000);
    const res = await step(s.rider, s.orderId, 'arrived-pickup');
    expect(res.body.error.details.reason).toBe('NO_FRESH_LOCATION');
  });

  it('invariant: INV-3 full lifecycle leaves the rider IDLE with 0 orders and the expected event sequence', async () => {
    const s = await assigned();
    await moveRider(t, s.rider.id, north(MG_ROAD, 30));
    await step(s.rider, s.orderId, 'arrived-pickup');
    await request(t.app)
      .post(api(`/orders/${s.orderId}/ready`))
      .set('authorization', `Bearer ${s.r.owner.token}`)
      .send({});
    expect((await step(s.rider, s.orderId, 'picked-up')).status).toBe(200);
    expect((await step(s.rider, s.orderId, 'delivered')).body.error.details.reason).toBe('OUTSIDE_DROP_GEOFENCE');
    await moveRider(t, s.rider.id, s.drop);
    const done = await step(s.rider, s.orderId, 'delivered');
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('DELIVERED');
    expect(await t.deps.redis.hmget(keys.rider(s.rider.id), 'status', 'active_orders')).toEqual(['IDLE', '0']);
    const types = (await eventsFor(t.deps.db, s.orderId)).map((e) => e.type);
    expect(types).toEqual([
      'order.placed',
      'order.accepted',
      'order.dispatching',
      'order.assigned',
      'order.at_pickup',
      'order.food_ready',
      'order.picked_up',
      'order.delivered',
    ]);
  });

  it('another rider cannot act on the order (404); tasks list shows next action', async () => {
    const s = await assigned();
    const stranger = await makeUser(t, 'rider');
    expect((await step(stranger, s.orderId, 'arrived-pickup')).status).toBe(404);
    const tasks = await request(t.app).get(api('/rider/tasks')).set('authorization', `Bearer ${s.rider.token}`);
    expect(tasks.body.items).toEqual([
      expect.objectContaining({ orderId: s.orderId, nextAction: 'ARRIVE_PICKUP', foodReady: false }),
    ]);
  });

  it('earnings: integer paise totals for the IST day', async () => {
    const s = await assigned();
    await moveRider(t, s.rider.id, north(MG_ROAD, 30));
    await step(s.rider, s.orderId, 'arrived-pickup');
    await request(t.app)
      .post(api(`/orders/${s.orderId}/ready`))
      .set('authorization', `Bearer ${s.r.owner.token}`)
      .send({});
    await step(s.rider, s.orderId, 'picked-up');
    await moveRider(t, s.rider.id, s.drop);
    await step(s.rider, s.orderId, 'delivered');
    const { rows } = await t.deps.db.query(`SELECT rider_payout_paise FROM orders WHERE id = $1`, [s.orderId]);
    const res = await request(t.app).get(api('/rider/earnings')).set('authorization', `Bearer ${s.rider.token}`);
    expect(res.body).toMatchObject({ date: '2026-12-01', deliveries: 1, payoutPaise: rows[0].rider_payout_paise });
    expect(Number.isInteger(res.body.payoutPaise)).toBe(true);
  });
});

describe('staleness sweeper (T17)', () => {
  it("regression: E009 a new shift is not swept because of the previous shift's old GPS", async () => {
    const rider = await makeUser(t, 'rider');
    // Left over from a shift that ended 25 minutes ago.
    const old = t.clock.now().getTime() - 25 * 60_000;
    await t.deps.redis.hset(keys.rider(rider.id), { status: 'OFFLINE', lat: 12.97, lng: 77.6, last_ping_at: old });
    const start = await request(t.app)
      .post(api('/rider/shift/start'))
      .set('authorization', `Bearer ${rider.token}`)
      .send({});
    expect(start.status).toBe(201);
    t.clock.advance(5_000);
    expect(await sweepStaleRiders(t.deps, engineFor(t.deps))).not.toContain(rider.id);
    expect(await t.deps.redis.hmget(keys.rider(rider.id), 'status', 'lat', 'last_ping_at')).toEqual([
      'IDLE',
      null,
      null,
    ]);
    // Still swept if the new shift itself stays silent for > 120 s.
    t.clock.advance(120_000);
    expect(await sweepStaleRiders(t.deps, engineFor(t.deps))).toContain(rider.id);
  });

  it('rider silent 121 s with an ASSIGNED order → order re-dispatched without them + alert (DEMO-5)', async () => {
    const s = await assigned();
    const backup = await makeOnlineRider(t, north(MG_ROAD, 1200));
    t.clock.advance(121_000);
    await moveRider(t, backup.id, north(MG_ROAD, 1200));
    const lost = await sweepStaleRiders(t.deps, engineFor(t.deps));
    expect(lost).toContain(s.rider.id);
    await t.runJobs();
    const offer = (await dispatchRepo.pendingOfferForOrder(t.deps.db, s.orderId))!;
    expect(offer.riderId).toBe(backup.id);
    const alerts = await t.deps.db.query(`SELECT type FROM alerts WHERE order_id = $1`, [s.orderId]);
    expect(alerts.rows.map((a) => a.type)).toContain('RIDER_LOST');
    expect(await t.deps.redis.zscore(keys.ridersGeo(), s.rider.id)).toBeNull();
  });

  it('PICKED_UP order with a stale rider → alert only, no re-dispatch', async () => {
    const s = await assigned();
    await moveRider(t, s.rider.id, north(MG_ROAD, 30));
    await step(s.rider, s.orderId, 'arrived-pickup');
    await request(t.app)
      .post(api(`/orders/${s.orderId}/ready`))
      .set('authorization', `Bearer ${s.r.owner.token}`)
      .send({});
    await step(s.rider, s.orderId, 'picked-up');
    t.clock.advance(121_000);
    await sweepStaleRiders(t.deps, engineFor(t.deps));
    const { rows } = await t.deps.db.query(`SELECT status FROM orders WHERE id = $1`, [s.orderId]);
    expect(rows[0].status).toBe('PICKED_UP');
    const alerts = await t.deps.db.query(`SELECT type FROM alerts WHERE order_id = $1`, [s.orderId]);
    expect(alerts.rows.map((a) => a.type)).toContain('RIDER_OFFLINE_WITH_FOOD');
  });

  it('regression: E012 a rider swept offline with food in the bag restarts the shift BUSY with the right active_orders', async () => {
    const s = await assigned();
    await moveRider(t, s.rider.id, north(MG_ROAD, 30));
    await step(s.rider, s.orderId, 'arrived-pickup');
    await request(t.app)
      .post(api(`/orders/${s.orderId}/ready`))
      .set('authorization', `Bearer ${s.r.owner.token}`)
      .send({});
    await step(s.rider, s.orderId, 'picked-up');
    t.clock.advance(121_000);
    expect(await sweepStaleRiders(t.deps, engineFor(t.deps))).toContain(s.rider.id);
    // Phone back on: the rider starts a new shift while still carrying the PICKED_UP order.
    const start = await request(t.app)
      .post(api('/rider/shift/start'))
      .set('authorization', `Bearer ${s.rider.token}`)
      .send({});
    expect(start.status).toBe(201);
    expect(start.body.status).toBe('BUSY');
    expect(
      await t.deps.redis.hmget(keys.rider(s.rider.id), 'status', 'active_orders'),
      'Redis must count the order still in the bag (INV-2)',
    ).toEqual(['BUSY', '1']);
  });
});

describe('regressions from R1', () => {
  it('regression: E002 a blocked stream read does not stall other Redis commands', async () => {
    const stop = startConsumer(
      t.deps.redis,
      { name: 'blocker', stream: keys.stream('dlq'), consumerId: 'c', handler: async () => {}, blockMs: 2000 },
      t.deps.logger,
    );
    await new Promise((r) => setTimeout(r, 100)); // consumer is now blocked in XREADGROUP
    const started = performance.now();
    await t.deps.redis.ping();
    expect(performance.now() - started).toBeLessThan(200);
    await stop();
  });

  it('regression: E003 a rotated refresh token points at its successor (replaced_by chain)', async () => {
    const u = await makeUser(t, 'customer');
    const login = await request(t.app).post(api('/auth/login')).send({ email: u.email, password: PASSWORD });
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    await request(t.app).post(api('/auth/refresh')).set('cookie', cookie);
    const { rows } = await t.deps.db.query<{ id: string; replaced_by: string | null }>(
      `SELECT id, replaced_by FROM refresh_tokens`,
    );
    expect(rows).toHaveLength(2);
    const old = rows.find((r) => r.replaced_by !== null)!;
    const successor = rows.find((r) => r.replaced_by === null)!;
    expect(old.replaced_by).toBe(successor.id);
  });
});

describe('customer tracking (T24)', () => {
  const track = (u: TestUser, id: string) =>
    request(t.app)
      .get(api(`/orders/${id}/tracking`))
      .set('authorization', `Bearer ${u.token}`);

  it('shows the timeline, the live rider and an ETA while ASSIGNED; hides the rider after delivery', async () => {
    const s = await assigned();
    const res = await track(s.customer, s.orderId);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ASSIGNED');
    expect(res.body.timeline.map((e: { status: string }) => e.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'DISPATCHING',
      'ASSIGNED',
    ]);
    expect(res.body.rider.location).toEqual(north(MG_ROAD, 600));
    expect(res.body.etaToDoorSec).toBeGreaterThan(0);

    await moveRider(t, s.rider.id, north(MG_ROAD, 30));
    await step(s.rider, s.orderId, 'arrived-pickup');
    await request(t.app)
      .post(api(`/orders/${s.orderId}/ready`))
      .set('authorization', `Bearer ${s.r.owner.token}`)
      .send({});
    await step(s.rider, s.orderId, 'picked-up');
    await moveRider(t, s.rider.id, s.drop);
    await step(s.rider, s.orderId, 'delivered');
    const done = await track(s.customer, s.orderId);
    expect(done.body.status).toBe('DELIVERED');
    expect(done.body.rider).toBeNull();
    expect(done.body.etaToDoorSec).toBeNull();
  });

  it('another customer gets 404, a restaurant 403, a bad id 400, no token 401', async () => {
    const s = await assigned();
    const other = await makeUser(t, 'customer');
    expect((await track(other, s.orderId)).status).toBe(404);
    expect((await track(s.r.owner, s.orderId)).status).toBe(403);
    expect((await track(s.customer, 'not-a-uuid')).status).toBe(400);
    expect((await request(t.app).get(api(`/orders/${s.orderId}/tracking`))).status).toBe(401);
  });
});

describe('online ETA (T31)', () => {
  it('accept writes the prediction, arrival fills the actual; speeds and accuracy come from those rows', async () => {
    const s = await assigned();
    const pred = await t.deps.db.query(
      `SELECT predicted_sec, baseline_sec, distance_m, model_version, actual_sec FROM eta_predictions WHERE order_id = $1`,
      [s.orderId],
    );
    expect(pred.rows).toHaveLength(1);
    expect(pred.rows[0]).toMatchObject({ model_version: 'heuristic', actual_sec: null });
    expect(pred.rows[0].predicted_sec).toBe(pred.rows[0].baseline_sec); // heuristic dispatch: same number
    expect(pred.rows[0].distance_m).toBeGreaterThan(500);

    t.clock.advance(240_000);
    await moveRider(t, s.rider.id, north(MG_ROAD, 30));
    await step(s.rider, s.orderId, 'arrived-pickup');
    const done = await t.deps.db.query(`SELECT actual_sec, arrived_at FROM eta_predictions WHERE order_id = $1`, [
      s.orderId,
    ]);
    expect(done.rows[0].actual_sec).toBe(240);

    const later = new Date(t.clock.now().getTime() + 1000);
    const road = pred.rows[0].distance_m * 1.35;
    const speeds = await etaRepo.riderSpeeds7d(t.deps.db, [s.rider.id], later);
    expect(speeds.get(s.rider.id)).toBeCloseTo(road / 240, 6);
    expect(await etaRepo.citySpeed60m(t.deps.db, later)).toBeCloseTo(road / 240, 6);
    expect(await etaRepo.citySpeed60m(t.deps.db, new Date(later.getTime() + 3600_000))).toBeNull();

    const ops = await makeUser(t, 'ops');
    const acc = await request(t.app)
      .get(api(`/ops/analytics/eta-accuracy?to=${new Date(later.getTime() + 60_000).toISOString()}`))
      .set('authorization', `Bearer ${ops.token}`);
    expect(acc.status).toBe(200);
    expect(acc.body.items).toEqual([
      expect.objectContaining({ modelVersion: 'heuristic', n: 1, maeSec: Math.abs(pred.rows[0].predicted_sec - 240) }),
    ]);
  });
});
