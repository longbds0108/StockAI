import { execFileSync } from "node:child_process";
import path from "node:path";
import { config } from "dotenv";

/**
 * Brings the dedicated E2E database up to the current migrations (non-destructive).
 * Tests create their own uniquely named users and stores, so no reset is needed.
 */
export default async function setup() {
  config({ path: path.resolve(__dirname, "../../../.env"), quiet: true });
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("E2E_DATABASE_URL is not set");
  const name = new URL(url).pathname.slice(1);
  if (!/e2e/i.test(name)) throw new Error(`Refusing to use non-E2E database "${name}"`);
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: path.resolve(__dirname, "../../../packages/db"),
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
    stdio: "pipe",
  });
}
