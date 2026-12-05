// `make seed`: deterministic demo city (12 zones, 300 restaurants, 2,000 riders, 50 customers, 2 ops).
// Demo logins: customer1@ / restaurant1@ / rider1@ / ops1@demo.local with SEED_PASSWORD.
import { parseArgs } from 'node:util';
import { loadSettings, dbNameFromUrl } from '../config/settings.ts';
import { createPool } from '../db/pool.ts';
import { buildWorld } from '../db/seed/world.ts';
import { seedWorld } from '../db/seed/seed.ts';
import { hashPassword } from '../lib/password.ts';

const settings = loadSettings();
if (settings.isProduction) {
  console.error('Refusing to seed demo data in production');
  process.exit(1);
}
if (!settings.seedPassword) {
  console.error('SEED_PASSWORD is not set in .env');
  process.exit(1);
}
// `--riders N` (make seed RIDERS=10000) grows the fleet for load tests; ids are deterministic, so re-seeding with a
// larger N only adds riders (existing rows are kept: ON CONFLICT DO NOTHING).
const { values } = parseArgs({ options: { riders: { type: 'string' } }, strict: false });
const riders = values.riders ? Number(values.riders) : undefined;
const pool = createPool(settings.databaseUrl, 2);
try {
  const counts = await seedWorld(
    pool,
    buildWorld({ seed: 1, ...(riders ? { riders } : {}) }),
    await hashPassword(settings.seedPassword),
  );
  console.log(`seeded ${dbNameFromUrl(settings.databaseUrl)}:`, counts);
} catch (err) {
  console.error('seed failed:', (err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
