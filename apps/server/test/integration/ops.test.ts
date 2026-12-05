// T27: ops orders list/detail (decision explainer data), reassign (audited), zones, rider detail, audit log.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Server } from 'socket.io';
import { eventsFor } from '../../src/events/outbox.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { createNotifier } from '../../src/realtime/notifier.ts';
import * as dispatchRepo from '../../src/modules/dispatch/repo.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import {
  MG_ROAD,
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
const get = (u: TestUser, p: string) => request(t.app).get(api(p)).set('authorization', `Bearer ${u.token}`);
const post = (u: TestUser, p: string, body: object = {}) =>
  request(t.app).post(api(p)).set('authorization', `Bearer ${u.token}`).send(body);

/** An order ASSIGNED to the nearer of two riders. */
async function assigned() {
  const r = await makeRestaurant(t);
  const near = await makeOnlineRider(t, north(MG_ROAD, 500));
  const far = await makeOnlineRider(t, north(MG_ROAD, 1500));
  const o = await acceptedOrder(t, r, 300);
  t.clock.set(o.dispatchAt);
  await moveRider(t, near.id, north(MG_ROAD, 500));
  await moveRider(t, far.id, north(MG_ROAD, 1500));
  await t.runJobs();
  const offer = (await dispatchRepo.pendingOfferForOrder(t.deps.db, o.orderId))!;
  const rider = offer.riderId === near.id ? near : far;
  const res = await request(t.app)
    .post(api(`/rider/offers/${offer.id}/accept`))
    .set('authorization', `Bearer ${rider.token}`)
    .set('idempotency-key', uuidv7())
    .send({});
  expect(res.status).toBe(200);
  return { ...o, r, rider, other: rider === near ? far : near };
}

describe('ops orders (T27)', () => {
  it('lists orders newest first with filters and a cursor', async () => {
    const ops = await makeUser(t, 'ops');
    const s = await assigned();
    t.clock.advance(1000);
    const second = await acceptedOrder(t, s.r, 900);
    const all = await get(ops, '/ops/orders?limit=1');
    expect(all.status).toBe(200);
    expect(all.body.items).toHaveLength(1);
    expect(all.body.items[0].id).toBe(second.orderId);
    const next = await get(ops, `/ops/orders?limit=1&cursor=${all.body.nextCursor}`);
    expect(next.body.items[0]).toMatchObject({ id: s.orderId, status: 'ASSIGNED', late: false });
    expect(next.body.items[0].assignedRider.id).toBe(s.rider.id);
    const assignedOnly = await get(ops, '/ops/orders?status=ASSIGNED');
    expect(assignedOnly.body.items.map((o: { id: string }) => o.id)).toEqual([s.orderId]);
  });

  it('late filter: an order past its promise counts as late', async () => {
    const ops = await makeUser(t, 'ops');
    const s = await assigned();
    expect((await get(ops, '/ops/orders?late=true')).body.items).toHaveLength(0);
    t.clock.advance(3 * 3600_000);
    const opsLater = await makeUser(t, 'ops'); // a fresh token: 3 h later the first one has expired (15 min)
    const late = await get(opsLater, '/ops/orders?late=true');
    expect(late.body.items.map((o: { id: string }) => o.id)).toEqual([s.orderId]);
  });

  it('customer 403, no token 401, bad filter 400', async () => {
    const customer = await makeUser(t, 'customer');
    const ops = await makeUser(t, 'ops');
    expect((await get(customer, '/ops/orders')).status).toBe(403);
    expect((await request(t.app).get(api('/ops/orders'))).status).toBe(401);
    expect((await get(ops, '/ops/orders?status=NOPE')).status).toBe(400);
  });

  it('AC2 (server): detail returns the decision record exactly as stored, with rider names, offers and timeline', async () => {
    const ops = await makeUser(t, 'ops');
    const s = await assigned();
    const res = await get(ops, `/ops/orders/${s.orderId}`);
    expect(res.status).toBe(200);
    const stored = await dispatchRepo.decisionsForOrder(t.deps.db, s.orderId);
    expect(res.body.decisions).toHaveLength(stored.length);
    const d = res.body.decisions[0];
    expect(d.chosenRiderId).toBe(s.rider.id);
    expect(d.candidates.map((c: { cost: number }) => c.cost)).toEqual(stored[0]!.candidates.map((c) => c.cost));
    expect(d.candidates[0].terms).toEqual(stored[0]!.candidates[0]!.terms);
    expect(d.candidates[0].riderName).not.toBe('');
    expect(res.body.offers[0]).toMatchObject({ riderId: s.rider.id, status: 'ACCEPTED' });
    expect(res.body.timeline.map((e: { type: string }) => e.type)).toContain('order.assigned');
    expect(res.body.drop).toBeDefined(); // ops sees the exact drop point
    expect((await get(ops, `/ops/orders/${uuidv7()}`)).status).toBe(404);
  });
});

describe('reassign (T27 AC3, server side)', () => {
  it('requires a reason, re-dispatches without the current rider, releases them and writes the audit log', async () => {
    const ops = await makeUser(t, 'ops');
    const s = await assigned();
    expect((await post(ops, `/ops/orders/${s.orderId}/reassign`, {})).status).toBe(400);
    const res = await post(ops, `/ops/orders/${s.orderId}/reassign`, { reason: 'Rider reported a flat tyre' });
    expect(res.status).toBe(202);
    const { rows } = await t.deps.db.query(
      `SELECT status, assigned_rider_id, excluded_rider_ids FROM orders WHERE id = $1`,
      [s.orderId],
    );
    expect(rows[0]).toMatchObject({ status: 'DISPATCHING', assigned_rider_id: null });
    expect(rows[0].excluded_rider_ids).toContain(s.rider.id);
    expect(await t.deps.redis.hget(keys.rider(s.rider.id), 'active_orders')).toBe('0');

    await moveRider(t, s.other.id, north(MG_ROAD, 1500));
    await t.runJobs();
    const offer = await dispatchRepo.pendingOfferForOrder(t.deps.db, s.orderId);
    expect(offer?.riderId).toBe(s.other.id);

    const audit = await get(ops, '/ops/audit');
    expect(audit.body.items[0]).toMatchObject({
      action: 'REASSIGN',
      targetId: s.orderId,
      reason: 'Rider reported a flat tyre',
      actorUserId: ops.id,
    });
  });

  it('409 when the order cannot be reassigned (still PLACED); restaurant 403', async () => {
    const ops = await makeUser(t, 'ops');
    const r = await makeRestaurant(t);
    const customer = await makeUser(t, 'customer');
    const placed = await request(t.app)
      .post(api('/orders'))
      .set('authorization', `Bearer ${customer.token}`)
      .set('idempotency-key', uuidv7())
      .send({
        restaurantId: r.id,
        items: [{ menuItemId: r.itemIds[0], quantity: 1 }],
        drop: north(MG_ROAD, 2000),
        dropAddress: 'x',
      });
    const res = await post(ops, `/ops/orders/${placed.body.id}/reassign`, { reason: 'testing' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
    expect((await post(r.owner, `/ops/orders/${placed.body.id}/reassign`, { reason: 'testing' })).status).toBe(403);
  });
});

describe('zones and riders', () => {
  it('zones come back as GeoJSON polygons', async () => {
    const ops = await makeUser(t, 'ops');
    await makeRestaurant(t);
    const res = await get(ops, '/ops/zones');
    expect(res.status).toBe(200);
    expect(res.body[0].boundary.type).toBe('Polygon');
    expect(res.body[0].boundary.coordinates[0][0]).toHaveLength(2);
  });

  it('rider detail: live status, position, GPS age, active orders and recent offers', async () => {
    const ops = await makeUser(t, 'ops');
    const s = await assigned();
    const res = await get(ops, `/ops/riders/${s.rider.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: s.rider.id, status: 'BUSY', activeOrders: 1 });
    expect(res.body.recentOffers[0]).toMatchObject({ orderId: s.orderId, status: 'ACCEPTED' });
    expect((await get(ops, `/ops/riders/${uuidv7()}`)).status).toBe(404);
  });
});

describe('regressions from R3', () => {
  it('regression: E015 after an ops reassign the previous rider gets rider:task-updated', async () => {
    const ops = await makeUser(t, 'ops');
    const s = await assigned();
    await post(ops, `/ops/orders/${s.orderId}/reassign`, { reason: 'Rider reported a flat tyre' });
    const events = await eventsFor(t.deps.db, s.orderId);
    const e = events.at(-1)!;
    expect(e.type).toBe('order.dispatching');
    const emitted: { room: string; event: string }[] = [];
    const io = {
      to: (room: string) => ({ emit: (event: string) => emitted.push({ room, event }) }),
    } as unknown as Server;
    await createNotifier(io, t.deps).onOrderEvent({
      streamId: '1-0',
      eventId: e.id,
      fields: {
        id: e.id,
        aggregateType: 'order',
        aggregateId: s.orderId,
        type: e.type,
        payload: JSON.stringify(e.payload),
        at: e.createdAt.toISOString(),
      },
    });
    expect(emitted, 'previous rider must hear that the task is gone').toContainEqual({
      room: `rider:${s.rider.id}`,
      event: 'rider:task-updated',
    });
  });
});
