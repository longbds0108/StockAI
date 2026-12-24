import path from "node:path";
import { config } from "dotenv";
import { defineConfig, devices } from "@playwright/test";

config({ path: path.resolve(__dirname, "../../.env"), quiet: true });
const E2E_DB = process.env.E2E_DATABASE_URL ?? "";
const PORT = 3100;
const WORKER_HEALTH = 3101;
// E2E documents live in their own private folder, never the dev one
const E2E_STORAGE = path.resolve(__dirname, "../../.data/e2e-documents");

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  // the dev server compiles each route on first visit
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Local machines use the installed Chrome; CI installs Playwright's Chromium.
    ...(process.env.CI ? {} : { channel: "chrome" }),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      // Dev server: the local-only magic-link helper is visible only outside production.
      command: `pnpm exec next dev -p ${PORT}`,
      url: `http://localhost:${PORT}/api/health/ready`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL: E2E_DB,
        APP_ENV: "local",
        APP_URL: `http://localhost:${PORT}`,
        AUTH_URL: `http://localhost:${PORT}`,
        ENABLE_ARC_TESTNET: "false",
        STORAGE_LOCAL_DIR: E2E_STORAGE,
      },
    },
    {
      // the real OCR worker drains the outbox, as in production
      command: "pnpm --filter @stockai/worker start",
      url: `http://127.0.0.1:${WORKER_HEALTH}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { DATABASE_URL: E2E_DB, STORAGE_LOCAL_DIR: E2E_STORAGE, WORKER_HEALTH_PORT: String(WORKER_HEALTH), WORKER_POLL_MS: "500" },
    },
  ],
});
