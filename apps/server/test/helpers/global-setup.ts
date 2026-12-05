// Runs once before the integration suite: applies migrations to the TEST database.
// The test containers must be up (`make test` starts them).
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { loadSettings } from '../../src/config/settings.ts';
import { createPool } from '../../src/db/pool.ts';
import { runMigrations } from '../../src/db/migrate.ts';

export default async function setup(): Promise<void> {
  const env = parseEnv(readFileSync(new URL('../../../../.env.test', import.meta.url), 'utf8')) as Record<
    string,
    string
  >;
  const settings = loadSettings(env); // throws unless DB ends with _test and Redis uses db 15
  const pool = createPool(settings.databaseUrlMigrate, 2);
  try {
    await runMigrations(pool);
  } finally {
    await pool.end();
  }
}
