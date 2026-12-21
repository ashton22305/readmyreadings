import { defineConfig, devices } from '@playwright/test';

const PORT = 4399;

/** Tests of the built site in real browsers: run `npm run build` first. */
export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  workers: process.env.CI ? 2 : 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The service worker reloads the page once, and would answer requests the tests replace.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
  ],
  webServer: {
    command: `npx astro preview --ignore-lock --port ${PORT}`,
    url: `http://localhost:${PORT}`,
  },
});
