import { defineConfig } from '@playwright/test';

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://siena_po_app:localdev@127.0.0.1:5432/siena_po';
const API_PORT = 8085;
const WEB_PORT = 4173;

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 390, height: 844 },
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: `node apps/api/dist/index.js`,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        ...process.env,
        PORT: String(API_PORT),
        DATABASE_URL,
        CORS_ORIGINS: `http://127.0.0.1:${WEB_PORT}`,
        DEFAULT_CHILD_SLUG: 'siena',
        READ_CACHE_TTL_MS: '0',
      },
    },
    {
      command: `npm --workspace @po/web run dev -- --host 127.0.0.1 --port ${WEB_PORT}`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      env: {
        ...process.env,
        API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`,
      },
    },
  ],
});
