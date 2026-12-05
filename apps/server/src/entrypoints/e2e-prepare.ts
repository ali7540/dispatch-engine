// Playwright global setup (T29): fresh TEST database + Redis DB 15 with the demo city, and a fixture file
// the browser tests read (accounts + the restaurant closest to the web app's default drop point).
// Runs only with NODE_ENV=test: settings.ts then refuses any database that does not end in _test.
import { writeFileSync } from 'node:fs';
import { loadSettings } from '../config/settings.ts';
import { createPool, many } from '../db/pool.ts';
import { runMigrations } from '../db/migrate.ts';
import { buildWorld } from '../db/seed/world.ts';
import { seedWorld } from '../db/seed/seed.ts';
import { hashPassword } from '../lib/password.ts';
import { createRedis, flushTestDb } from '../redis/client.ts';

/** The web app's default delivery point when the customer doesn't move the pin (apps/web/src/lib/geo.ts). */
const WEB_DEFAULT_DROP = { lat: 12.9716, lng: 77.5946 };
const MAX_RESTAURANT_DISTANCE_M = 1500; // keeps the simulated ride in the e2e test short

const out = process.argv[2];
if (!out) throw new Error('usage: e2e-prepare <fixture.json>');
const settings = loadSettings();
if (!settings.isTest || !settings.seedPassword) throw new Error('e2e-prepare runs only with .env.test (NODE_ENV=test)');

const owner = createPool(settings.databaseUrlMigrate, 2);
const redis = createRedis(settings.redisUrl);
try {
  await runMigrations(owner);
  const tables = await many<{ tablename: string }>(
    owner,
    // Our tables only: keep the migration log and PostGIS's own spatial_ref_sys (truncating it breaks every SRID).
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('schema_migrations', 'spatial_ref_sys')`,
  );
  await owner.query(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await flushTestDb(redis);
  await seedWorld(owner, buildWorld({ seed: 1 }), await hashPassword(settings.seedPassword));

  const [restaurant] = await many<{ id: string; name: string; email: string; lat: number; lng: number; m: number }>(
    owner,
    `SELECT r.id, r.name, u.email, ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng,
            ST_Distance(r.location, ST_MakePoint($2, $1)::geography) AS m
       FROM restaurants r JOIN users u ON u.id = r.owner_user_id
      ORDER BY r.location <-> ST_MakePoint($2, $1)::geography LIMIT 1`,
    [WEB_DEFAULT_DROP.lat, WEB_DEFAULT_DROP.lng],
  );
  if (!restaurant || restaurant.m > MAX_RESTAURANT_DISTANCE_M)
    throw new Error('No seeded restaurant close enough to the default drop point');
  writeFileSync(
    out,
    JSON.stringify(
      {
        password: settings.seedPassword,
        drop: WEB_DEFAULT_DROP,
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          email: restaurant.email,
          location: { lat: restaurant.lat, lng: restaurant.lng },
        },
      },
      null,
      2,
    ),
  );
  console.log(`e2e: test DB ready; restaurant "${restaurant.name}" ${Math.round(restaurant.m)} m from the drop point`);
} finally {
  await owner.end();
  redis.disconnect();
}
