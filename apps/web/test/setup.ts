import { loadTestEnv } from "./env";

process.env.DATABASE_URL = loadTestEnv();
process.env.APP_ENV = "local";
process.env.APP_URL = "http://localhost:3000";
process.env.ENABLE_ARC_TESTNET = "false";
process.env.AUTH_SECRET ||= "test-secret-test-secret-test-secret-0000";
