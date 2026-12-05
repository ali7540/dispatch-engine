// Cross-role browser tests (T23 smoke, T29 DEMO flows). `make test-e2e` runs everything against its OWN stack:
//   - test Postgres + Redis DB 15 (from the committed .env.test; never the dev database),
//   - API on :3100 + worker, started after `e2e:prepare` resets and seeds the test DB,
//   - Vite on :5174 proxying to that API,
//   - short offers (DISPATCH_OFFER_TTL_SEC=5, TESTING §1) so DEMO-2 doesn't wait 20 s.
// First time only: `npx playwright install chromium`. Test containers must be up (`make test-up`).
import { defineConfig } from '@playwright/test';

const API_PORT = 3100;
const WEB_PORT = 5174;
export const FIXTURE_FILE = 'e2e/.fixture.json';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1, // one shared test database; flows run one after another
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: /perf\// },
    // T27 AC1 measurement, run on demand: `npm run e2e:perf -w @de/web` (not part of `make test-e2e`).
    { name: 'perf', use: { browserName: 'chromium' }, testMatch: /perf\/.*\.spec\.ts/ },
  ],
  webServer: [
    {
      // Prepare first (it flushes Redis), then API + worker together.
      command: `npm run -w @de/server e2e:prepare -- ../web/${FIXTURE_FILE} && npx concurrently -k -n api,worker "npm run -w @de/server e2e:api" "npm run -w @de/server e2e:worker"`,
      cwd: '../..',
      url: `http://localhost:${API_PORT}/readyz`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        PORT: String(API_PORT),
        API_PUBLIC_URL: `http://localhost:${API_PORT}`,
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
        DISPATCH_OFFER_TTL_SEC: '5',
        LOG_LEVEL: 'warn',
      },
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}/login`,
      timeout: 60_000,
      reuseExistingServer: false,
      env: { VITE_API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
