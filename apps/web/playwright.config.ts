import path from "node:path";
import { config } from "dotenv";
import { defineConfig, devices } from "@playwright/test";

config({ path: path.resolve(__dirname, "../../.env"), quiet: true });
const E2E_DB = process.env.E2E_DATABASE_URL ?? "";
// Optional: run the app and the worker with their least-privilege roles (packages/db/prisma/roles.sql), and the worker
// from its production bundle. E2E_DATABASE_URL stays the owner: global setup migrates with it.
const WEB_DB = process.env.E2E_WEB_DATABASE_URL ?? E2E_DB;
const WORKER_DB = process.env.E2E_WORKER_DATABASE_URL ?? E2E_DB;
const WORKER_CMD = process.env.E2E_WORKER_BUNDLE === "1" ? "pnpm --filter @stockai/worker start:prod" : "pnpm --filter @stockai/worker start";
const PORT = 3100;
const WORKER_HEALTH = 3101;
// E2E documents live in their own private folder, never the dev one
const E2E_STORAGE = path.resolve(__dirname, "../../.data/e2e-documents");

export default defineConfig({
  testDir: "./e2e",
  // these need a local chain and have their own config: playwright.arc.config.ts
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  // the dev server compiles each route on first visit
  expect: { timeout: 20_000 },
  // on GitHub also as annotations: they name the failed test without opening the log
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
  use: {
    // the M0–M3.1 tests read the Vietnamese interface; global.spec.ts covers the English default
    locale: "vi-VN",
    storageState: { cookies: [{ name: "stockai_lang", value: "vi", domain: "localhost", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [] },
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Local machines use the installed Chrome; CI installs Playwright's Chromium.
    ...(process.env.CI ? {} : { channel: "chrome" }),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], locale: "vi-VN" }, testIgnore: ["global.spec.ts", "language.spec.ts", "arc/**"] },
    { name: "mobile", use: { ...devices["Pixel 7"], locale: "vi-VN" }, testIgnore: ["global.spec.ts", "language.spec.ts", "arc/**"] },
    { name: "global", use: { ...devices["Desktop Chrome"], locale: "en-US", timezoneId: "Asia/Singapore", storageState: { cookies: [], origins: [] } }, testMatch: ["global.spec.ts", "language.spec.ts"] },
  ],
  webServer: [
    {
      // Dev server: the local-only sign-in code is visible only outside production.
      command: `pnpm exec next dev -p ${PORT}`,
      // "live", not "ready": Playwright starts the servers before global setup applies the migrations
      url: `http://localhost:${PORT}/api/health/live`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL: WEB_DB,
        DIRECT_URL: "",
        EMAIL_PROVIDER: "",
        STORAGE_DRIVER: "local",
        APP_ENV: "local",
        APP_URL: `http://localhost:${PORT}`,
        AUTH_URL: `http://localhost:${PORT}`,
        ENABLE_ARC_TESTNET: "false",
        // sample answers: end-to-end tests never call the paid model
        AI_MODE: "mock",
        LLM_API_KEY: "",
        STORAGE_LOCAL_DIR: E2E_STORAGE,
      },
    },
    {
      // the real OCR worker drains the outbox, as in production
      command: WORKER_CMD,
      url: `http://127.0.0.1:${WORKER_HEALTH}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { APP_ENV: "local", DATABASE_URL: WORKER_DB, STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: E2E_STORAGE, WORKER_HEALTH_PORT: String(WORKER_HEALTH), WORKER_POLL_MS: "500" },
    },
  ],
});
