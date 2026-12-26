import { defineConfig, devices } from '@playwright/test';

// `npm run test:e2e` starts the whole stack itself (needs Docker).
// It uses the installed Google Chrome, which can play the same video formats people's browsers can.
// Set E2E_BASE_URL to run the read-only page checks against a deployed copy instead.
const remote = process.env.E2E_BASE_URL;
// A copy already running from e2e/stack.mjs, stand-ins included.
const stack = process.env.E2E_STACK_URL;
const baseURL = remote || stack || 'http://localhost:5188';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  // One container does the media work, so a few browsers at once is plenty.
  workers: 3,
  fullyParallel: true,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL, actionTimeout: 20_000, channel: 'chrome', trace: 'retain-on-failure', permissions: ['clipboard-read', 'clipboard-write'] },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: remote ? /(media|large|recovery|accounts)\.spec/ : /recovery\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: remote ? /pages\.spec/ : /(pages|accounts)\.spec/ },
    // Restarts the container, so it runs alone after everything else.
    ...(remote ? [] : [{ name: 'recovery', use: { ...devices['Desktop Chrome'] }, testMatch: /recovery\.spec/, dependencies: ['desktop', 'mobile'] }]),
  ],
  webServer: remote || stack ? undefined : { command: 'node e2e/stack.mjs', url: 'http://localhost:5188/api/config', reuseExistingServer: !process.env.CI, timeout: 600_000, stdout: 'pipe', gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 } },
});
