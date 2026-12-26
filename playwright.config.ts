import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
  },
  // Manage Vite preview directly with shell:false and targeted child.kill()
  // instead of Playwright's webServer plugin (whose Windows taskkill hangs).
  globalSetup: './tests/e2e/global-setup.ts',
});
