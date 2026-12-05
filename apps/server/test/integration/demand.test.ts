// T32: ml-refresh stores forecasts idempotently (AC2); repositioning suggestions are display-only (AC3).
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pointEwkt, polygonEwkt } from '../../src/lib/geo-sql.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { createDemandService } from '../../src/modules/demand/service.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { acceptedOrder, makeRestaurant, makeUser, type TestUser } from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const get = (u: TestUser, p: string) => request(t.app).get(`/api/v1${p}`).set('authorization', `Bearer ${u.token}`);

describe('forecast refresh (AC2)', () => {
  it('forecast > job stores forecasts idempotently per bucket and model version', async () => {
    const r = await makeRestaurant(t);
    // Yesterday at the same time: 3 orders in this zone → seasonal naive (the fake model) forecasts 3.
    const yesterday = new Date(t.clock.now().getTime() - 86_400_000 + 15 * 60_000);
    t.clock.set(yesterday);
    for (let i = 0; i < 3; i++) await acceptedOrder(t, r);
    t.clock.set(new Date(yesterday.getTime() + 86_400_000 - 15 * 60_000));

    const svc = createDemandService(t.deps);
    expect(await svc.refresh()).toBeGreaterThan(0);
    const first = await t.deps.db.query(
      `SELECT zone_id, bucket_start, model_version, predicted_orders FROM demand_forecasts ORDER BY bucket_start`,
    );
    t.clock.advance(60_000); // the next run, same buckets
    await svc.refresh();
    const second = await t.deps.db.query(
      `SELECT zone_id, bucket_start, model_version, predicted_orders FROM demand_forecasts ORDER BY bucket_start`,
    );
    expect(second.rows).toEqual(first.rows); // same rows, not duplicated
    expect(first.rows.every((x) => x.model_version === 'fake-demand-v1')).toBe(true);
    expect(first.rows.find((x) => x.zone_id === r.zoneId && Number(x.predicted_orders) === 3)).toBeDefined();
  });
});

describe('suggestions (AC3)', () => {
  async function zone(name: string, west: number): Promise<string> {
    const id = uuidv7();
    await t.deps.db.query(`INSERT INTO zones (id, name, boundary) VALUES ($1, $2, $3)`, [
      id,
      name,
      polygonEwkt([
        { lat: 12.9, lng: west },
        { lat: 12.9, lng: west + 0.05 },
        { lat: 12.95, lng: west + 0.05 },
        { lat: 12.95, lng: west },
      ]),
    ]);
    return id;
  }

  async function idleRiderIn(lat: number, lng: number) {
    const u = await makeUser(t, 'rider');
    await t.deps.db.query(`UPDATE riders SET live_status = 'IDLE', last_location = $2 WHERE id = $1`, [
      u.id,
      pointEwkt({ lat, lng }),
    ]);
    return u;
  }

  it('a zone whose forecast exceeds its idle riders gets a suggestion naming a donor zone; nothing is moved', async () => {
    const ops = await makeUser(t, 'ops');
    const busy = await zone('Busy Zone', 77.5);
    const quiet = await zone('Quiet Zone', 77.6);
    const riders = await Promise.all([1, 2, 3, 4, 5].map((i) => idleRiderIn(12.92, 77.62 + i * 0.001)));
    const now = t.clock.now().getTime();
    const next = Math.floor(now / 900_000) * 900_000 + 900_000;
    for (let k = 0; k < 4; k++)
      await t.deps.db.query(
        `INSERT INTO demand_forecasts (zone_id, bucket_start, model_version, predicted_orders, created_at)
         VALUES ($1, $3, 'demand-test', 6, $4), ($2, $3, 'demand-test', 1, $4)`,
        [busy, quiet, new Date(next + k * 900_000), t.clock.now()],
      );

    const res = await get(ops, '/ops/demand/forecast?horizonMin=60');
    expect(res.status).toBe(200);
    const byName = Object.fromEntries(res.body.zones.map((z: { zoneName: string }) => [z.zoneName, z]));
    expect(byName['Busy Zone']).toMatchObject({ predictedTotal: 24, availableRiders: 0 });
    expect(byName['Busy Zone'].suggestion).toMatchObject({ shortfallRiders: 12, fromZoneName: 'Quiet Zone' });
    expect(byName['Quiet Zone']).toMatchObject({ predictedTotal: 4, availableRiders: 5, suggestion: null });
    expect(res.body.modelVersion).toBe('demand-test');

    // Display-only: riders are untouched.
    const { rows } = await t.deps.db.query(`SELECT live_status FROM riders WHERE id = ANY($1)`, [
      riders.map((r) => r.id),
    ]);
    expect(rows.every((r) => r.live_status === 'IDLE')).toBe(true);
  });

  it('customer 403; bad horizon 400', async () => {
    const customer = await makeUser(t, 'customer');
    const ops = await makeUser(t, 'ops');
    expect((await get(customer, '/ops/demand/forecast')).status).toBe(403);
    expect((await get(ops, '/ops/demand/forecast?horizonMin=50')).status).toBe(400);
  });
});
