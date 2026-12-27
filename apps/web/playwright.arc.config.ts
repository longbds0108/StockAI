import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";
import { CIRCLE_URL, EXECUTOR, FACTORY, RESOLVER, RPC_URL } from "./e2e/arc/keys";
import { SIM_KEY } from "./test/circle-sim";

/**
 * The payment flow in a real browser: the app, the OCR/forecast worker and the payment worker run as in production,
 * against a chain on this computer and a simulation of Circle's servers (e2e/arc/server.mts). Nothing here reaches Arc
 * Testnet, and no result of it is evidence of a payment there.
 */
const [web, worker] = base.webServer as { command: string; url: string; env: Record<string, string> }[];
const chainEnv = { ENABLE_ARC_TESTNET: "true", ARC_RPC_URL: RPC_URL, ARC_FACTORY_ADDRESS: FACTORY, ARC_EXECUTOR_ADDRESS: EXECUTOR.address, ARC_RESOLVER_ADDRESS: RESOLVER.address };
const PAYMENTS_HEALTH = 3102;

export default defineConfig({
  ...base,
  testDir: "./e2e/arc",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 420_000,
  use: { ...base.use, actionTimeout: 25_000 },
  projects: [
    { name: "arc-desktop", use: { ...devices["Desktop Chrome"], locale: "vi-VN" }, testMatch: "golden.spec.ts" },
    { name: "arc-mobile", use: { ...devices["Pixel 7"], locale: "vi-VN" }, testMatch: "dispute.spec.ts" },
  ],
  webServer: [
    { command: "pnpm --filter @stockai/payment-worker exec tsx ../web/e2e/arc/server.mts", url: `${CIRCLE_URL}/health`, reuseExistingServer: false, timeout: 60_000, stdout: "pipe" },
    { ...web!, reuseExistingServer: false, env: { ...web!.env, ...chainEnv, CIRCLE_APP_ID: "00000000-0000-4000-8000-000000000001", CIRCLE_API_KEY: SIM_KEY, CIRCLE_API_URL: CIRCLE_URL, CIRCLE_ENTITY_SECRET: "" } },
    { ...worker!, reuseExistingServer: false },
    {
      command: "pnpm --filter @stockai/payment-worker start",
      cwd: path.resolve(__dirname),
      url: `http://127.0.0.1:${PAYMENTS_HEALTH}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe",
      env: {
        APP_ENV: "local", DATABASE_URL: process.env.E2E_PAYMENTS_DATABASE_URL ?? process.env.E2E_DATABASE_URL ?? "", ...chainEnv, LOCAL_EXECUTOR_KEY: EXECUTOR.key,
        CIRCLE_API_KEY: "", CIRCLE_ENTITY_SECRET: "", CIRCLE_EXECUTOR_WALLET_ID: "", PAYMENT_POLL_MS: "700", PAYMENT_HEALTH_PORT: String(PAYMENTS_HEALTH),
      },
    },
  ],
});
