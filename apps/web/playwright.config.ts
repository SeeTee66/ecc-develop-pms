import { defineConfig, devices } from '@playwright/test';

/**
 * E2E configuration. The stack (PostgreSQL embedded + API + Next) is brought up
 * by `scripts/e2e.sh`; `E2E_BASE_URL` tells Playwright where the web app is.
 * One worker: the specs share a tenant created on a synthetic database.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3200',
    trace: 'retain-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
});
