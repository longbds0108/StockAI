import { loadTestEnv } from "./env";

process.env.DATABASE_URL = loadTestEnv();
process.env.DIRECT_URL = process.env.DATABASE_URL;
process.env.STORAGE_DRIVER = "local"; // never a real bucket, whatever .env says
process.env.EMAIL_PROVIDER = "";
// no test may ever sign in to a developer's mailbox
process.env.GMAIL_USER = "";
process.env.GMAIL_APP_PASSWORD = "";
process.env.APP_ENV = "local";
process.env.APP_URL = "http://localhost:3000";
process.env.ENABLE_ARC_TESTNET = "false";
// a developer's .env also serves the payment worker; no test of the web app may see its secret
delete process.env.CIRCLE_ENTITY_SECRET;
process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret-0000";
// private document storage for tests: a throwaway folder, never the dev data dir
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.STORAGE_LOCAL_DIR = mkdtempSync(path.join(os.tmpdir(), "stockai-test-docs-"));
