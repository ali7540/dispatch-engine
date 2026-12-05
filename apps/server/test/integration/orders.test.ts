// T09 (placement + idempotency) and T10 (restaurant lifecycle).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eventsFor } from '../../src/events/outbox.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { makeRestaurant, makeUser, orderBody, type TestRestaurant, type TestUser } from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;
const place = (u: TestUser, body: unknown, key = uuidv7()) =>
  request(t.app)
    .post(api('/orders'))
    .set('authorization', `Bearer ${u.token}`)
    .set('idempotency-key', key)
    .send(body as object);

async function placed(): Promise<{ r: TestRestaurant; c: TestUser; orderId: string }> {
  const r = await makeRestaurant(t);
  const c = await makeUser(t, 'customer');
  const res = await place(c, orderBody(r));
  expect(res.status).toBe(201);
  return { r, c, orderId: res.body.id };
}

describe('order placement (T09)', () => {
  it('invariant: INV-8 totals are computed server-side; client-sent prices are rejected', async () => {
    const r = await makeRestaurant(t, { prices: [24900, 5000] });
    const c = await makeUser(t, 'customer');
    const ok = await place(
      c,
      orderBody(r, {
        items: [
          { menuItemId: r.itemIds[0], quantity: 2 },
          { menuItemId: r.itemIds[1], quantity: 1 },
        ],
      }),
    );
    expect(ok.status).toBe(201);
    expect(ok.body.itemsTotalPaise).toBe(54800);
    expect(ok.body.status).toBe('PLACED');
    expect(Number.isInteger(ok.body.deliveryFeePaise)).toBe(true);
    const bad = await place(c, { ...orderBody(r), itemsTotalPaise: 1 });
    expect(bad.status).toBe(400);
  });

  it('idempotency: same key + same body → same response with Idempotent-Replayed', async () => {
    const r = await makeRestaurant(t);
    const c = await makeUser(t, 'customer');
    const key = uuidv7();
    const a = await place(c, orderBody(r), key);
    const b = await place(c, orderBody(r), key);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect(b.headers['idempotent-replayed']).toBe('true');
  });

  it('idempotency: same key + different body → 422', async () => {
    const r = await makeRestaurant(t);
    const c = await makeUser(t, 'customer');
    const key = uuidv7();
    await place(c, orderBody(r), key);
    const res = await place(c, orderBody(r, { dropAddress: 'Different' }), key);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('idempotency: 10 parallel identical requests create exactly one order', async () => {
    const r = await makeRestaurant(t);
    const c = await makeUser(t, 'customer');
    const key = uuidv7();
    const results = await Promise.all(Array.from({ length: 10 }, () => place(c, orderBody(r), key)));
    const ids = new Set(results.filter((x) => x.status === 201).map((x) => x.body.id));
    expect(ids.size).toBe(1);
    const { rows } = await t.deps.db.query(`SELECT count(*)::int AS n FROM orders`);
    expect(rows[0].n).toBe(1);
    expect(results.every((x) => x.status === 201 || x.status === 409)).toBe(true);
  });

  it('missing Idempotency-Key → 400', async () => {
    const r = await makeRestaurant(t);
    const c = await makeUser(t, 'customer');
    const res = await request(t.app).post(api('/orders')).set('authorization', `Bearer ${c.token}`).send(orderBody(r));
    expect(res.status).toBe(400);
  });

  it('order.placed outbox row is written in the same transaction', async () => {
    const { orderId } = await placed();
    const events = await eventsFor(t.deps.db, orderId);
    expect(events.map((e) => e.type)).toEqual(['order.placed']);
  });

  it('a failed placement leaves no order and no event (transaction rollback)', async () => {
    const r = await makeRestaurant(t);
    const c = await makeUser(t, 'customer');
    // Break the insert of order_items by deleting the menu item between validation and insert is racy;
    // instead make the outbox insert fail via a CHECK constraint on aggregate_type using a temporary trigger.
    await t.ownerPool.query(
      `CREATE OR REPLACE FUNCTION fail_events() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`,
    );
    await t.ownerPool.query(
      `CREATE TRIGGER fail_events BEFORE INSERT ON order_events FOR EACH ROW EXECUTE FUNCTION fail_events()`,
    );
    try {
      const res = await place(c, orderBody(r));
      expect(res.status).toBe(500);
      const { rows } = await t.deps.db.query(
        `SELECT (SELECT count(*) FROM orders)::int AS o, (SELECT count(*) FROM order_items)::int AS i`,
      );
      expect(rows[0]).toEqual({ o: 0, i: 0 });
    } finally {
      await t.ownerPool.query(`DROP TRIGGER fail_events ON order_events`);
    }
  });

  it('restaurant view hides exact drop; other customer gets 404', async () => {
    const { r, orderId } = await placed();
    const asRestaurant = await request(t.app)
      .get(api(`/orders/${orderId}`))
      .set('authorization', `Bearer ${r.owner.token}`);
    expect(asRestaurant.status).toBe(200);
    expect(asRestaurant.body.drop).toBeUndefined();
    expect(asRestaurant.body.dropAddress).toBeUndefined();
    const stranger = await makeUser(t, 'customer');
    expect(
      (
        await request(t.app)
          .get(api(`/orders/${orderId}`))
          .set('authorization', `Bearer ${stranger.token}`)
      ).status,
    ).toBe(404);
  });

  it('RESTAURANT_CLOSED, ITEM_UNAVAILABLE, OUT_OF_SERVICE_AREA', async () => {
    const c = await makeUser(t, 'customer');
    const closed = await makeRestaurant(t, { isOpen: false });
    expect((await place(c, orderBody(closed))).body.error.code).toBe('RESTAURANT_CLOSED');

    const r = await makeRestaurant(t);
    await t.deps.db.query(`UPDATE menu_items SET is_available = false WHERE id = $1`, [r.itemIds[0]]);
    const unavailable = await place(c, orderBody(r));
    expect(unavailable.body.error.code).toBe('ITEM_UNAVAILABLE');
    expect(unavailable.body.error.details.itemIds).toEqual([r.itemIds[0]]);

    const other = await makeRestaurant(t);
    const foreignItem = await place(c, orderBody(r, { items: [{ menuItemId: other.itemIds[0], quantity: 1 }] }));
    expect(foreignItem.body.error.code).toBe('ITEM_UNAVAILABLE'); // item of another restaurant

    const mumbai = await place(c, orderBody(other, { drop: { lat: 19.07, lng: 72.87 } }));
    expect(mumbai.status).toBe(422);
    expect(mumbai.body.error.code).toBe('OUT_OF_SERVICE_AREA');
  });
});

describe('restaurant lifecycle (T10)', () => {
  const act = (u: TestUser, method: 'post' | 'patch', path: string, body: object = {}) =>
    request(t.app)[method](api(path)).set('authorization', `Bearer ${u.token}`).send(body);

  it('accept sets prep, ready, dispatch and promised times and schedules dispatch (SMART)', async () => {
    const { r, orderId } = await placed();
    const res = await act(r.owner, 'post', `/orders/${orderId}/accept`, { prepSec: 1200 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'ACCEPTED',
      prepSec: 1200,
      readyAtEstimate: '2026-12-01T12:20:00.000Z',
      dispatchAt: '2026-12-01T12:08:00.000Z', // ready − 600 s ETA − 120 s buffer
    });
    expect(t.scheduler.scheduled).toEqual([{ orderId, version: 2, dispatchAt: new Date('2026-12-01T12:08:00.000Z') }]);
  });

  it('wrong owner → 404; wrong state → 409 INVALID_TRANSITION with details', async () => {
    const { orderId } = await placed();
    const other = await makeRestaurant(t);
    expect((await act(other.owner, 'post', `/orders/${orderId}/accept`, { prepSec: 900 })).status).toBe(404);
    const { r: r2, orderId: o2 } = await placed();
    await act(r2.owner, 'post', `/orders/${o2}/reject`, { reason: 'TOO_BUSY' });
    const res = await act(r2.owner, 'post', `/orders/${o2}/accept`, { prepSec: 900 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { from: 'REJECTED', action: 'accept' },
    });
  });

  // Customer cancel is only allowed from PLACED, so accept and cancel exclude each other in
  // every interleaving (overlapping → version check, sequential → state check). Ops may
  // cancel an ACCEPTED order, so using ops here made the result depend on timing (E011).
  it('regression: E011 concurrent accept and cancel → exactly one wins, version increments once', async () => {
    const { r, c, orderId } = await placed();
    const [a, b] = await Promise.all([
      act(r.owner, 'post', `/orders/${orderId}/accept`, { prepSec: 900 }),
      act(c, 'post', `/orders/${orderId}/cancel`, { reason: 'test' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const { rows } = await t.deps.db.query(`SELECT version FROM orders WHERE id = $1`, [orderId]);
    expect(rows[0].version).toBe(2);
  });

  it('invariant: INV-4 every transition writes exactly one event row', async () => {
    const { r, orderId } = await placed();
    await act(r.owner, 'post', `/orders/${orderId}/accept`, { prepSec: 900 });
    await act(r.owner, 'patch', `/orders/${orderId}/prep-time`, { prepSec: 1500 });
    await act(r.owner, 'post', `/orders/${orderId}/ready`);
    await act(r.owner, 'post', `/orders/${orderId}/cancel`, { reason: 'kitchen fire' });
    const types = (await eventsFor(t.deps.db, orderId)).map((e) => e.type);
    expect(types).toEqual([
      'order.placed',
      'order.accepted',
      'order.prep_time_changed',
      'order.food_ready',
      'order.cancelled',
    ]);
    expect(t.scheduler.cancelled).toEqual([orderId]);
  });

  it('customer can cancel only while PLACED', async () => {
    const { r, c, orderId } = await placed();
    await act(r.owner, 'post', `/orders/${orderId}/accept`, { prepSec: 900 });
    const res = await act(c, 'post', `/orders/${orderId}/cancel`, { reason: 'changed mind' });
    expect(res.status).toBe(409);
    expect(res.body.error.details.reason).toBe('ACTOR_NOT_ALLOWED');
    const { c: c2, orderId: o2 } = await placed();
    expect((await act(c2, 'post', `/orders/${o2}/cancel`, { reason: 'changed mind' })).body.status).toBe('CANCELLED');
  });

  it('prep-time change reschedules dispatch while ACCEPTED; mark ready twice → 409', async () => {
    const { r, orderId } = await placed();
    await act(r.owner, 'post', `/orders/${orderId}/accept`, { prepSec: 900 });
    const res = await act(r.owner, 'patch', `/orders/${orderId}/prep-time`, { prepSec: 1800 });
    expect(res.body.readyAtEstimate).toBe('2026-12-01T12:30:00.000Z');
    expect(t.scheduler.scheduled.at(-1)?.dispatchAt.toISOString()).toBe('2026-12-01T12:18:00.000Z'); // 12:30 ready − 600 s ETA − 120 s buffer
    expect((await act(r.owner, 'post', `/orders/${orderId}/ready`)).status).toBe(200);
    expect((await act(r.owner, 'post', `/orders/${orderId}/ready`)).status).toBe(409);
  });

  it('restaurant order list is scoped to its own restaurant', async () => {
    const { r } = await placed();
    await placed(); // another restaurant's order
    const res = await request(t.app).get(api('/restaurant/me/orders')).set('authorization', `Bearer ${r.owner.token}`);
    expect(res.body.items).toHaveLength(1);
  });
});
