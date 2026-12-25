// The real server in real browsers. On GitHub: a real MongoDB, and desktop Chrome, an Android phone and an iPhone (Safari engine).
import { defineConfig, devices } from '@playwright/test';
const real = process.env.TEST_MONGODB_URI; const local = process.env.CI ? {} : { launchOptions: { executablePath: '/usr/bin/google-chrome' } };
export default defineConfig({
  testDir: 'tests/e2e', timeout: 60_000, expect: { timeout: 10_000 }, fullyParallel: false, workers: 1, retries: process.env.CI ? 1 : 0, reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: 'http://127.0.0.1:4800', screenshot: 'only-on-failure', ...local },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'android', use: { ...devices['Pixel 7'] } }, ...(process.env.CI ? [{ name: 'iphone', use: { ...devices['iPhone 14'] } }] : [])],
  webServer: { command: `node ${real ? '' : '--import ./tests/memdb.mjs '}server/index.js`, url: 'http://127.0.0.1:4800/healthz', reuseExistingServer: false, timeout: 60_000, env: { PORT: '4800', APP_ENV: 'test', OWNER_PIN: '4321', MONGODB_URI: real || 'memory', DB_NAME: 'commercial_e2e' } },
});
