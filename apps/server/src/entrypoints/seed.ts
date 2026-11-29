// `make seed`: deterministic demo city (12 zones, 300 restaurants, 2,000 riders, 50 customers, 2 ops).
// Demo logins: customer1@ / restaurant1@ / rider1@ / ops1@demo.local with SEED_PASSWORD.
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
const pool = createPool(settings.databaseUrl, 2);
try {
  const counts = await seedWorld(pool, buildWorld({ seed: 1 }), await hashPassword(settings.seedPassword));
  console.log(`seeded ${dbNameFromUrl(settings.databaseUrl)}:`, counts);
} catch (err) {
  console.error('seed failed:', (err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
