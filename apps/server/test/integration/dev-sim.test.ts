// T22: /dev/sim/* routes (API.md §9) and the post-run invariant checker.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadSettings } from '../../src/config/settings.ts';
import { checkInvariants } from '../../src/modules/dev/invariants.ts';
import { isDevDatabase } from '../../src/modules/dev/service.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { acceptedOrder, makeRestaurant, makeUser } from '../helpers/factories.ts';

let on: TestContext; // SIM_ENABLED=true
let off: TestContext; // default settings (SIM_ENABLED=false)
beforeAll(async () => {
  on = await createTestContext({ settings: { ...loadSettings(process.env), simEnabled: true } });
  off = await createTestContext();
});
beforeEach(() => on.reset());
afterAll(async () => {
  await on.close();
  await off.close();
});

const api = (p: string) => `/api/v1${p}`;

describe('/dev/sim routes', () => {
  it('are not registered at all unless SIM_ENABLED=true', async () => {
    const ops = await makeUser(off, 'ops');
    const res = await request(off.app)
      .post(api('/dev/sim/tokens'))
      .set('authorization', `Bearer ${ops.token}`)
      .send({ count: 1 });
    expect(res.status).toBe(404);
  });

  it('T38 AC2: in production every /dev/* path is 404, even if SIM_ENABLED slipped past the settings guard', async () => {
    const prod = await createTestContext({
      settings: { ...loadSettings(process.env), nodeEnv: 'production', isProduction: true, simEnabled: true },
    });
    try {
      const ops = await makeUser(prod, 'ops');
      for (const path of ['/dev/sim/tokens', '/dev/sim/rider-tokens', '/dev/sim/runs', '/dev/sim/reset']) {
        const res = await request(prod.app).post(api(path)).set('authorization', `Bearer ${ops.token}`).send({});
        expect(res.status, path).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
    } finally {
      await prod.close();
    }
  });

  it('require the ops role', async () => {
    const rider = await makeUser(on, 'rider');
    expect((await request(on.app).post(api('/dev/sim/tokens')).send({ count: 1 })).status).toBe(401);
    const res = await request(on.app)
      .post(api('/dev/sim/tokens'))
      .set('authorization', `Bearer ${rider.token}`)
      .send({ count: 1 });
    expect(res.status).toBe(403);
  });

  it('issues working tokens for simulated riders only, and restaurant tokens with their restaurant id', async () => {
    const ops = await makeUser(on, 'ops');
    const sim = await makeUser(on, 'rider');
    const human = await makeUser(on, 'rider');
    await on.ownerPool.query(`UPDATE riders SET is_simulated = (id = $1)`, [sim.id]);
    const res = await request(on.app)
      .post(api('/dev/sim/rider-tokens'))
      .set('authorization', `Bearer ${ops.token}`)
      .send({ count: 10 });
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { userId: string }) => i.userId)).toEqual([sim.id]);
    expect(res.body.items.map((i: { userId: string }) => i.userId)).not.toContain(human.id);
    const me = await request(on.app).get(api('/me')).set('authorization', `Bearer ${res.body.items[0].token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.id).toBe(sim.id);

    const r = await makeRestaurant(on);
    const rt = await request(on.app)
      .post(api('/dev/sim/tokens'))
      .set('authorization', `Bearer ${ops.token}`)
      .send({ role: 'restaurant', count: 5 });
    expect(rt.body.items).toEqual([{ userId: r.owner.id, token: expect.any(String), restaurantId: r.id }]);
  });

  it('validates the count (1..20000)', async () => {
    const ops = await makeUser(on, 'ops');
    const res = await request(on.app)
      .post(api('/dev/sim/tokens'))
      .set('authorization', `Bearer ${ops.token}`)
      .send({ count: 20_001 });
    expect(res.status).toBe(400);
  });

  it('reset refuses anything but a *_dev database', async () => {
    const ops = await makeUser(on, 'ops');
    const res = await request(on.app).post(api('/dev/sim/reset')).set('authorization', `Bearer ${ops.token}`);
    expect(res.status).toBe(403);
    expect(isDevDatabase('postgres://u:p@localhost:5432/dispatch_dev')).toBe(true);
    expect(isDevDatabase('postgres://u:p@localhost:5432/dispatch_test')).toBe(false);
    expect(isDevDatabase('postgres://u:p@localhost:5432/dispatch')).toBe(false);
    expect(isDevDatabase('not a url')).toBe(false);
  });

  it('records a run and checks invariants when it finishes', async () => {
    const ops = await makeUser(on, 'ops');
    const auth = { authorization: `Bearer ${ops.token}` };
    const start = await request(on.app).post(api('/dev/sim/runs')).set(auth).send({ scenario: 'normal', seed: 7 });
    expect(start.status).toBe(201);
    const fin = await request(on.app)
      .post(api(`/dev/sim/runs/${start.body.id}/finish`))
      .set(auth)
      .send({ metrics: { offers: 3 } });
    expect(fin.status).toBe(200);
    expect(fin.body.invariantsPassed).toBe(true);
    const { rows } = await on.ownerPool.query(
      `SELECT mode, scenario, seed, metrics, finished_at FROM sim_runs WHERE id = $1`,
      [start.body.id],
    );
    expect(rows[0]).toMatchObject({
      mode: 'live',
      scenario: 'normal',
      seed: 7,
      metrics: { offers: 3, invariantsPassed: true },
    });
    expect(rows[0].finished_at).not.toBeNull();
  });
});

describe('invariant checker', () => {
  it('LIVE-1 flags an order stuck in DISPATCHING with no offer and no attempt for > 2 min', async () => {
    const r = await makeRestaurant(on);
    const { orderId } = await acceptedOrder(on, r);
    const from = new Date(on.clock.now().getTime() - 3_600_000);
    const at = (msAgo: number) => new Date(on.clock.now().getTime() - msAgo);
    await on.ownerPool.query(`UPDATE orders SET status = 'DISPATCHING', dispatching_at = $2 WHERE id = $1`, [
      orderId,
      at(60_000),
    ]);
    const live1 = async () => (await checkInvariants(on.deps.db, from, on.clock.now())).find((c) => c.id === 'LIVE-1')!;
    expect((await live1()).violations).toBe(0); // 1 min: still within the grace period
    await on.ownerPool.query(`UPDATE orders SET dispatching_at = $2 WHERE id = $1`, [orderId, at(180_000)]);
    expect((await live1()).examples).toEqual([orderId]); // 3 min with nothing happening: stuck
  });

  it('passes on clean data and flags a pickup before the food was ready (INV-7)', async () => {
    const r = await makeRestaurant(on);
    const { orderId } = await acceptedOrder(on, r);
    const from = new Date(on.clock.now().getTime() - 3_600_000);
    const to = new Date(on.clock.now().getTime() + 3_600_000);
    expect((await checkInvariants(on.deps.db, from, to)).every((c) => c.violations === 0)).toBe(true);

    await on.ownerPool.query(`UPDATE orders SET picked_up_at = $2, food_ready_at = NULL WHERE id = $1`, [
      orderId,
      on.clock.now(),
    ]);
    const inv7 = (await checkInvariants(on.deps.db, from, to)).find((c) => c.id === 'INV-7')!;
    expect(inv7.violations).toBe(1);
    expect(inv7.examples).toEqual([orderId]);
  });
});
