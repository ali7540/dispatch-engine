// Two test projects: `unit` (no external resources) and `integration` (test Postgres + Redis DB 15).
// Env comes from the committed ../../.env.test — never from your dev .env (see docs/TESTING.md §2).
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'vitest/config';

const testEnv = parseEnv(readFileSync(new URL('../../.env.test', import.meta.url), 'utf8')) as Record<string, string>;

export default defineConfig({
  test: {
    env: testEnv,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      thresholds: { 'src/domain/**': { lines: 90 } },
    },
    projects: [
      { extends: true, test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          globalSetup: ['test/helpers/global-setup.ts'],
          fileParallelism: false, // one file at a time: tests share one DB
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
