// the database is chosen by the script, after it proved that this is not production
if (!process.env.COMPAT_DATABASE_URL || !process.env.COMPAT_STATE) throw new Error("run packages/db/scripts/neon-branch-check.sh");
Object.assign(process.env, {
  DATABASE_URL: process.env.COMPAT_DATABASE_URL, DIRECT_URL: "", APP_ENV: "local", APP_URL: "http://localhost:3000", AUTH_SECRET: "compat-compat-compat-compat-compat-0000",
  STORAGE_DRIVER: "local", EMAIL_PROVIDER: "", ENABLE_ARC_TESTNET: "false", AI_MODE: "", LLM_API_KEY: "", FX_PROVIDER: "off",
});
