import path from "node:path";
import { config } from "dotenv";

/** Loads the root .env and returns the dedicated test database URL. */
export function loadTestEnv(): string {
  config({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });
  // the developer's own assistant settings and paid key never reach a test
  process.env.AI_MODE = "";
  process.env.LLM_API_KEY = "";
  // no test reaches an exchange rate service; tests that need rates inject a provider
  process.env.FX_PROVIDER = "off";
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set");
  const dbName = new URL(url).pathname.replace(/^\//, "");
  // Safety: the suite drops the schema, so refuse anything that is not clearly a test database.
  if (!/test/i.test(dbName)) throw new Error(`Refusing to run tests against non-test database "${dbName}"`);
  return url;
}
