// `make migrate`: applies SQL migrations using the owner role (DATABASE_URL_MIGRATE).
import { loadSettings } from '../config/settings.ts';
import { createPool } from '../db/pool.ts';
import { runMigrations } from '../db/migrate.ts';

const settings = loadSettings();
const pool = createPool(settings.databaseUrlMigrate, 2);
try {
  const r = await runMigrations(pool);
  console.log(
    `migrations applied: ${r.applied.length ? r.applied.join(', ') : 'none'} (already applied: ${r.skipped.length})`,
  );
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
