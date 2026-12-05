// `make seed-eval`: (re)builds the copilot eval world (evals/copilot/eval-world.md) in the EVAL database.
// Refuses any database whose name does not end in _eval.
import { dbNameFromUrl, loadSettings } from '../config/settings.ts';
import { createPool, many } from '../db/pool.ts';
import { runMigrations } from '../db/migrate.ts';
import { seedEvalWorld } from '../db/seed/eval-world.ts';

const settings = loadSettings();
if (!settings.databaseUrlEval) throw new Error('DATABASE_URL_EVAL is not set');
const evalDb = dbNameFromUrl(settings.databaseUrlEval);
if (!evalDb.endsWith('_eval'))
  throw new Error(`Refusing to seed "${evalDb}": the eval database name must end in _eval`);
// Same owner credentials as the dev migrations, pointed at the eval database.
const ownerUrl = settings.databaseUrlMigrate.replace(/\/[^/?]+(\?|$)/, `/${evalDb}$1`);
const pool = createPool(ownerUrl, 2);
try {
  await runMigrations(pool);
  const tables = await many<{ tablename: string }>(
    pool,
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('schema_migrations', 'spatial_ref_sys')`,
  );
  await pool.query(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await seedEvalWorld(pool);
  const [c] = await many<{ orders: number; offers: number }>(
    pool,
    `SELECT (SELECT count(*)::int FROM orders) AS orders, (SELECT count(*)::int FROM offers) AS offers`,
  );
  console.log(`eval world ready in ${evalDb}:`, c);
} finally {
  await pool.end();
}
