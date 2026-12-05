// Live mode driver (FR-SIM-2): drives the REAL running API in wall-clock time with simulated
// riders, restaurants and customers, then asks the server to check invariants over the run.
import { BLR_BBOX } from '../../../server/src/db/seed/world.ts';
import { SeededRng } from '../../../server/src/lib/clock.ts';
import type { Scenario } from '../world/scenarios.ts';
import { demandCurve, localHourOf, pointNear } from '../world/model.ts';
import { RestaurantAgent, RiderAgent, newStats, placeOrder, type LiveStats, type MenuInfo } from './agents.ts';
import { Api, pool, sleep, type Json } from './http.ts';

export interface LiveOptions {
  apiUrl: string;
  opsEmail: string;
  opsPassword: string;
  scenario: Scenario;
  riders: number;
  minutes: number;
  /** Orders per hour at the current local time's demand level (scaled from the scenario). */
  ordersPerHour: number;
  seed: number;
  log?: (msg: string) => void;
}

const CENTRE = { lat: 12.9716, lng: 77.5946 };

export async function runLive(o: LiveOptions): Promise<{ stats: LiveStats; finish: Json }> {
  const log = o.log ?? (() => undefined);
  const rng = new SeededRng(o.seed);
  const anon = new Api(o.apiUrl);

  const login = await anon.post('/auth/login', { email: o.opsEmail, password: o.opsPassword });
  if (login.status !== 200)
    throw new Error(`ops login failed (${login.status}): is the API running and the DB seeded?`);
  const ops = anon.withToken(login.body.accessToken);
  const tokens = async (role: string, count: number) => {
    const res = await ops.post('/dev/sim/tokens', { role, count });
    if (res.status === 404) throw new Error('Dev routes are off: set SIM_ENABLED=true in .env and restart the API');
    if (res.status !== 200) throw new Error(`token request failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.items as { userId: string; token: string; restaurantId?: string }[];
  };

  const run = await ops.post('/dev/sim/runs', {
    scenario: o.scenario.name,
    seed: o.seed,
    config: { riders: o.riders, minutes: o.minutes, ordersPerHour: o.ordersPerHour },
  });
  log(`run ${run.body.id} (strategy ${run.body.strategy})`);

  // --- people ---
  const stats = newStats();
  const now0 = Date.now();
  const riderTokens = await tokens('rider', o.riders);
  const riders = riderTokens.map(
    (t) => new RiderAgent(t.userId, anon.withToken(t.token), pointNear(rng, CENTRE, 9000, BLR_BBOX), rng, stats, now0),
  );
  await pool(riders, 50, async (r) => {
    if (!(await r.startShift())) stats.apiErrors++;
  });
  log(`${riders.length} riders on shift`);

  const restaurantTokens = await tokens('restaurant', 1000);
  const restaurants = restaurantTokens.map((t) => new RestaurantAgent(anon.withToken(t.token), rng, stats, now0));
  const customers = (await tokens('customer', 1000)).map((t) => anon.withToken(t.token));
  const menus: MenuInfo[] = [];
  await pool(restaurantTokens, 20, async (t) => {
    const res = await ops.get(`/restaurants/${t.restaurantId}`);
    if (res.status === 200 && res.body.isOpen) {
      const itemIds = (res.body.menu as { id: string; isAvailable: boolean }[])
        .filter((m) => m.isAvailable)
        .map((m) => m.id);
      if (itemIds.length) menus.push({ restaurantId: t.restaurantId!, location: res.body.location, itemIds });
    }
  });
  log(`${restaurants.length} restaurants, ${menus.length} open menus, ${customers.length} customers`);
  if (!menus.length || !customers.length) throw new Error('No open restaurants or customers: run `make seed` first');

  // --- main loop: one tick per second ---
  const end = now0 + o.minutes * 60_000;
  let nextOrderAt = Date.now();
  let lastLog = 0;
  while (Date.now() < end) {
    const now = Date.now();
    const perMs = (o.ordersPerHour * demandCurve(localHourOf(now))) / 3_600_000;
    while (nextOrderAt <= now) {
      void placeOrder(
        customers[Math.floor(rng.next() * customers.length)]!,
        menus[Math.floor(rng.next() * menus.length)]!,
        rng,
        stats,
      );
      nextOrderAt += -Math.log(Math.max(1e-12, rng.next())) / perMs;
    }
    await Promise.all([...riders.map((r) => r.tick(now)), ...restaurants.map((r) => r.tick(now))]);
    if (now - lastLog > 30_000) {
      lastLog = now;
      log(`${Math.round((end - now) / 1000)} s left · ${JSON.stringify(stats)}`);
    }
    await sleep(Math.max(0, 1000 - (Date.now() - now)));
  }

  // Let in-flight work settle, then close the run (server checks invariants).
  await sleep(2000);
  // The ops access token may have expired during a long run: log in again for the final call.
  const relogin = await anon.post('/auth/login', { email: o.opsEmail, password: o.opsPassword });
  const finish = await anon
    .withToken(relogin.body.accessToken)
    .post(`/dev/sim/runs/${run.body.id}/finish`, { metrics: { client: stats } });
  return { stats, finish: finish.body };
}
