// T07: restaurant listing, detail, owner updates and ownership checks.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { MG_ROAD, makeRestaurant, makeUser, makeZone, north } from '../helpers/factories.ts';

let t: TestContext;
beforeAll(async () => {
  t = await createTestContext();
});
beforeEach(() => t.reset());
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;

describe('restaurants', () => {
  it('list returns only open restaurants within 7 km ordered by distance', async () => {
    const zoneId = await makeZone(t.deps.db);
    const near = await makeRestaurant(t, { zoneId, location: north(MG_ROAD, 500), name: 'Near' });
    const mid = await makeRestaurant(t, { zoneId, location: north(MG_ROAD, 3000), name: 'Mid' });
    await makeRestaurant(t, { zoneId, location: north(MG_ROAD, 1000), isOpen: false, name: 'Closed' });
    await makeRestaurant(t, { zoneId, location: north(MG_ROAD, 9000), name: 'Far' });
    const c = await makeUser(t, 'customer');
    const res = await request(t.app)
      .get(api(`/restaurants?lat=${MG_ROAD.lat}&lng=${MG_ROAD.lng}`))
      .set('authorization', `Bearer ${c.token}`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((r: { id: string }) => r.id)).toEqual([near.id, mid.id]);
    expect(res.body.items[0].distanceM).toBeGreaterThanOrEqual(495);
    expect(res.body.items[0].distanceM).toBeLessThanOrEqual(505);
  });

  it('pagination with cursor', async () => {
    const zoneId = await makeZone(t.deps.db);
    for (let i = 1; i <= 3; i++) await makeRestaurant(t, { zoneId, location: north(MG_ROAD, i * 100) });
    const c = await makeUser(t, 'customer');
    const page1 = await request(t.app)
      .get(api(`/restaurants?lat=${MG_ROAD.lat}&lng=${MG_ROAD.lng}&limit=2`))
      .set('authorization', `Bearer ${c.token}`);
    expect(page1.body.items).toHaveLength(2);
    const page2 = await request(t.app)
      .get(api(`/restaurants?lat=${MG_ROAD.lat}&lng=${MG_ROAD.lng}&limit=2&cursor=${page1.body.nextCursor}`))
      .set('authorization', `Bearer ${c.token}`);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('detail includes the menu', async () => {
    const r = await makeRestaurant(t, { prices: [10000, 20000, 30000] });
    const c = await makeUser(t, 'customer');
    const res = await request(t.app)
      .get(api(`/restaurants/${r.id}`))
      .set('authorization', `Bearer ${c.token}`);
    expect(res.status).toBe(200);
    expect(res.body.menu).toHaveLength(3);
  });

  it('owner updates own restaurant and menu item', async () => {
    const r = await makeRestaurant(t);
    const auth = `Bearer ${r.owner.token}`;
    const upd = await request(t.app)
      .patch(api('/restaurant/me'))
      .set('authorization', auth)
      .send({ isOpen: false, defaultPrepSec: 1200 });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ isOpen: false, defaultPrepSec: 1200 });
    const item = await request(t.app)
      .patch(api(`/restaurant/me/menu-items/${r.itemIds[0]}`))
      .set('authorization', auth)
      .send({ isAvailable: false });
    expect(item.body.isAvailable).toBe(false);
  });

  it("owner cannot update another restaurant's menu item → 404", async () => {
    const mine = await makeRestaurant(t);
    const other = await makeRestaurant(t);
    const res = await request(t.app)
      .patch(api(`/restaurant/me/menu-items/${other.itemIds[0]}`))
      .set('authorization', `Bearer ${mine.owner.token}`)
      .send({ pricePaise: 100 });
    expect(res.status).toBe(404);
  });

  it('validation: prepSec and pricePaise ranges', async () => {
    const r = await makeRestaurant(t);
    const auth = `Bearer ${r.owner.token}`;
    expect(
      (await request(t.app).patch(api('/restaurant/me')).set('authorization', auth).send({ defaultPrepSec: 60 }))
        .status,
    ).toBe(400);
    expect(
      (
        await request(t.app)
          .patch(api(`/restaurant/me/menu-items/${r.itemIds[0]}`))
          .set('authorization', auth)
          .send({ pricePaise: 50 })
      ).status,
    ).toBe(400);
  });
});
