// Test data builders. They insert real rows into the TEST database and return what tests need.
// Ids are fresh uuidv7s; locations default to central Bengaluru.
import request from 'supertest';
import type { Role } from '@de/shared';
import type { Pool } from 'pg';
import type { LatLng } from '../../src/domain/geo.ts';
import { pointEwkt, polygonEwkt } from '../../src/lib/geo-sql.ts';
import { uuidv7 } from '../../src/lib/ids.ts';
import { hashPassword } from '../../src/lib/password.ts';
import { issueAccessToken } from '../../src/modules/auth/tokens.ts';
import { setOnShift, writePing } from '../../src/modules/riders/live-state.ts';
import type { TestContext } from './deps.ts';

export const PASSWORD = 'correct-horse-battery';
let cachedHash: Promise<string> | undefined;
const passwordHash = () => (cachedHash ??= hashPassword(PASSWORD));

export const MG_ROAD: LatLng = { lat: 12.9756, lng: 77.6066 };
/** A point `metres` north of `p`. */
export const north = (p: LatLng, metres: number): LatLng => ({
  lat: p.lat + (metres / 6_371_000) * (180 / Math.PI),
  lng: p.lng,
});

export interface TestUser {
  id: string;
  email: string;
  role: Role;
  token: string;
}

let n = 0;
const next = () => ++n;

/** One zone covering the whole city bbox (enough for most tests). */
export async function makeZone(db: Pool, name = `Zone ${next()}`): Promise<string> {
  const id = uuidv7();
  await db.query(`INSERT INTO zones (id, name, boundary) VALUES ($1, $2, $3)`, [
    id,
    name,
    polygonEwkt([
      { lat: 12.85, lng: 77.45 },
      { lat: 12.85, lng: 77.75 },
      { lat: 13.1, lng: 77.75 },
      { lat: 13.1, lng: 77.45 },
    ]),
  ]);
  return id;
}

export async function makeUser(t: TestContext, role: Role, email?: string): Promise<TestUser> {
  const id = uuidv7();
  const addr = email ?? `${role}${next()}@test.local`;
  await t.deps.db.query(`INSERT INTO users (id, email, password_hash, role, name) VALUES ($1, $2, $3, $4, $5)`, [
    id,
    addr,
    await passwordHash(),
    role,
    `${role[0]!.toUpperCase()}${role.slice(1)} Tester`,
  ]);
  if (role === 'rider') await t.deps.db.query(`INSERT INTO riders (id, vehicle) VALUES ($1, 'BIKE')`, [id]);
  const token = await tokenFor(t, { id, role });
  return { id, email: addr, role, token };
}

export function tokenFor(t: TestContext, u: { id: string; role: Role }, sid = uuidv7()): Promise<string> {
  return issueAccessToken(
    { sub: u.id, role: u.role, sid },
    t.deps.settings.jwtSecret,
    t.clock.now(),
    t.deps.settings.accessTokenTtlSec,
  );
}

export interface TestRestaurant {
  id: string;
  owner: TestUser;
  zoneId: string;
  location: LatLng;
  itemIds: string[];
}

export async function makeRestaurant(
  t: TestContext,
  opts: { zoneId?: string; location?: LatLng; isOpen?: boolean; prices?: number[]; name?: string } = {},
): Promise<TestRestaurant> {
  const owner = await makeUser(t, 'restaurant');
  const zoneId = opts.zoneId ?? (await makeZone(t.deps.db));
  const location = opts.location ?? MG_ROAD;
  const id = uuidv7();
  await t.deps.db.query(
    `INSERT INTO restaurants (id, owner_user_id, name, location, zone_id, address_text, is_open, default_prep_sec)
     VALUES ($1, $2, $3, $4, $5, 'Test Road', $6, 900)`,
    [id, owner.id, opts.name ?? `Test Kitchen ${next()}`, pointEwkt(location), zoneId, opts.isOpen ?? true],
  );
  const itemIds: string[] = [];
  for (const [i, price] of (opts.prices ?? [24900, 5000]).entries()) {
    const itemId = uuidv7();
    itemIds.push(itemId);
    await t.deps.db.query(`INSERT INTO menu_items (id, restaurant_id, name, price_paise) VALUES ($1, $2, $3, $4)`, [
      itemId,
      id,
      `Dish ${i + 1}`,
      price,
    ]);
  }
  return { id, owner, zoneId, location, itemIds };
}

export function orderBody(r: TestRestaurant, over: Record<string, unknown> = {}) {
  return {
    restaurantId: r.id,
    items: [{ menuItemId: r.itemIds[0], quantity: 2 }],
    drop: north(r.location, 3000),
    dropAddress: '42 Customer Street',
    ...over,
  };
}

// ---------- Phase 2 helpers ----------

/** A rider on shift at `at`, with a fresh GPS ping (now − 1 s). Writes the same Redis state the API would. */
export async function makeOnlineRider(
  t: TestContext,
  at: LatLng,
  opts: { idleMinutes?: number } = {},
): Promise<TestUser> {
  const rider = await makeUser(t, 'rider');
  const now = t.clock.now().getTime();
  const shiftId = uuidv7();
  await t.deps.db.query(`INSERT INTO rider_shifts (id, rider_id, started_at) VALUES ($1, $2, $3)`, [
    shiftId,
    rider.id,
    new Date(now),
  ]);
  await t.deps.db.query(`UPDATE riders SET live_status = 'IDLE' WHERE id = $1`, [rider.id]);
  await setOnShift(t.deps.redis, rider.id, shiftId, 2, now - (opts.idleMinutes ?? 0) * 60_000);
  await writePing(t.deps.redis, rider.id, { lat: at.lat, lng: at.lng, accuracyM: 10, recordedAtMs: now - 1000 });
  return rider;
}

/** Move a rider (fresh ping at the current clock time). */
export async function moveRider(t: TestContext, riderId: string, at: LatLng): Promise<void> {
  await writePing(t.deps.redis, riderId, {
    lat: at.lat,
    lng: at.lng,
    accuracyM: 10,
    recordedAtMs: t.clock.now().getTime(),
  });
}

/** Customer places an order and the restaurant accepts it; returns ids and the dispatch time. */
export async function acceptedOrder(
  t: TestContext,
  r: TestRestaurant,
  prepSec = 1200,
): Promise<{ orderId: string; customer: TestUser; dispatchAt: Date }> {
  const customer = await makeUser(t, 'customer');
  const placed = await request(t.app)
    .post('/api/v1/orders')
    .set('authorization', `Bearer ${customer.token}`)
    .set('idempotency-key', uuidv7())
    .send(orderBody(r));
  if (placed.status !== 201) throw new Error(`place failed: ${JSON.stringify(placed.body)}`);
  const accepted = await request(t.app)
    .post(`/api/v1/orders/${placed.body.id}/accept`)
    .set('authorization', `Bearer ${r.owner.token}`)
    .send({ prepSec });
  if (accepted.status !== 200) throw new Error(`accept failed: ${JSON.stringify(accepted.body)}`);
  return { orderId: placed.body.id, customer, dispatchAt: new Date(accepted.body.dispatchAt) };
}
