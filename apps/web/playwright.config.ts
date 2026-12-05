// Browser smoke tests (T23 AC2). Needs the stack running (`make dev` + `make dev-web`) and a seeded DB.
// First time only: `npx playwright install chromium`.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  use: { baseURL: process.env['WEB_URL'] ?? 'http://localhost:5173', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
