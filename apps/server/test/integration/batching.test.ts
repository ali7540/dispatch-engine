// T21: batching in the real engine — a BUSY rider can take a second compatible order, never a third (INV-2).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { engineFor } from '../../src/bootstrap.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import * as dispatchRepo from '../../src/modules/dispatch/repo.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { MG_ROAD, acceptedOrder, makeOnlineRider, makeRestaurant, north, type TestUser } from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext({}, { realDispatch: true });
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const pending = (orderId: string) => dispatchRepo.pendingOfferForOrder(t.deps.db, orderId);
const dispatching = (id: string) => t.deps.db.query(`UPDATE orders SET status = 'DISPATCHING' WHERE id = $1`, [id]);
const accept = (rider: TestUser, offerId: string) =>
  request(t.app)
    .post(`/api/v1/rider/offers/${offerId}/accept`)
    .set('authorization', `Bearer ${rider.token}`)
    .set('idempotency-key', uuidv7())
    .send({});

/** One rider (the only one nearby) already carrying one order from restaurant `r`. */
async function busyRider() {
  const r = await makeRestaurant(t);
  const rider = await makeOnlineRider(t, north(MG_ROAD, 300));
  const first = await acceptedOrder(t, r);
  await dispatching(first.orderId);
  await engineFor(t.deps).attempt(first.orderId);
  const offer = (await pending(first.orderId))!;
  expect(offer.isBatch).toBe(false);
  expect((await accept(rider, offer.id)).status).toBe(200);
  return { r, rider };
}

describe('batching (T21)', () => {
  it('offers a compatible second order from the same restaurant to the BUSY rider as a batch', async () => {
    const { r, rider } = await busyRider();
    const second = await acceptedOrder(t, r);
    await dispatching(second.orderId);
    await engineFor(t.deps).attempt(second.orderId);
    const offer = (await pending(second.orderId))!;
    expect(offer).toMatchObject({ riderId: rider.id, isBatch: true });
    expect((await accept(rider, offer.id)).status).toBe(200);
    expect(await t.deps.redis.hmget(keys.rider(rider.id), 'status', 'active_orders')).toEqual(['BUSY', '2']);
    const tasks = await request(t.app).get('/api/v1/rider/tasks').set('authorization', `Bearer ${rider.token}`);
    expect(tasks.body.items).toHaveLength(2);
  });

  it('never offers an order from a different restaurant to a BUSY rider', async () => {
    const { rider } = await busyRider();
    const other = await makeRestaurant(t, { location: north(MG_ROAD, 100) });
    const o = await acceptedOrder(t, other);
    await dispatching(o.orderId);
    await engineFor(t.deps).attempt(o.orderId);
    expect((await pending(o.orderId))?.riderId).not.toBe(rider.id);
  });

  it('invariant: INV-2 concurrent dispatch of two batchable orders → one offer to the rider, never above max_batch', async () => {
    const { r, rider } = await busyRider();
    const a = await acceptedOrder(t, r);
    const b = await acceptedOrder(t, r);
    await dispatching(a.orderId);
    await dispatching(b.orderId);
    const engine = engineFor(t.deps);
    await Promise.all([engine.attempt(a.orderId), engine.attempt(b.orderId)]);
    const offers = [await pending(a.orderId), await pending(b.orderId)].filter((o) => o?.riderId === rider.id);
    expect(offers).toHaveLength(1);
    expect((await accept(rider, offers[0]!.id)).status).toBe(200);

    // Rider is now full (2 = max_batch): the remaining order must not be offered to them.
    const left = offers[0]!.orderId === a.orderId ? b.orderId : a.orderId;
    await engine.attempt(left);
    expect((await pending(left))?.riderId).not.toBe(rider.id);
    const { rows } = await t.deps.db.query(
      `SELECT count(*)::int AS n FROM orders WHERE assigned_rider_id = $1 AND status IN ('ASSIGNED','AT_PICKUP','PICKED_UP')`,
      [rider.id],
    );
    expect(rows[0].n).toBe(2);
  });
});
