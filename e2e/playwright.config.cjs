const { defineConfig } = require('playwright/test');
const port = 8090;
module.exports = defineConfig({
  testDir: '.', fullyParallel: true, workers: 3, timeout: 30_000, expect: { timeout: 8000 }, reporter: 'list', outputDir: '../test-results',
  use: { baseURL: `http://localhost:${port}`, trace: 'off' },
  webServer: {
    command: 'node reset.cjs && node ../server/src/main.ts', port, reuseExistingServer: false,
    env: { PORT: String(port), ORIGIN: `http://localhost:${port}`, LIMIT_SCALE: '1000', DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://jordchat@127.0.0.1:5433/jordchat_e2e' },
  },
});
