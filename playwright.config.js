import { defineConfig } from '@playwright/test';

// *.live.spec.js hit real YouTube. Run them only on demand (LIVE=1): repeated
// automated loads get flagged as a bot and can affect the user's own browsing.
export default defineConfig({
  testDir: 'tests/e2e',
  testIgnore: process.env.LIVE ? [] : ['**/*.live.spec.js'],
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
});
