import { defineRailway, github, preserve, project, service } from "railway/iac";

/**
 * Railway runs two services: the background worker (ADR-004) and the payment worker (ADR-006), which holds the
 * executor's credentials and nothing else. The web app is on Vercel and the database on Neon.
 * `railway config plan` shows what would change; `railway config apply` changes it. Secrets are typed into the
 * Railway dashboard once and only referenced here with preserve(): no value ever belongs in this file.
 */
export default defineRailway(() => {
  const worker = service("worker", {
    source: github("longbds0108/StockAI", { branch: "main" }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/worker/Dockerfile",
      watchPatterns: ["apps/worker/**", "packages/**", "pnpm-lock.yaml", ".dockerignore"],
    },
    // stays 200 during a database or storage outage: restarting would not help
    healthcheck: "/health",
    healthcheckTimeout: 60,
    // one replica near Neon and R2 (Singapore). A second one is safe, but costs twice as much.
    replicas: { "asia-southeast1-eqsg3a": 1 },
    env: {
      APP_ENV: "staging",
      STORAGE_DRIVER: "r2",
      STORAGE_REGION: "auto",
      // reconcile: the daily comparison of stock with the ledger
      WORKER_JOBS: "ocr,forecast,reconcile",
      WORKER_CONCURRENCY: "1",
      DATABASE_POOL_MAX: "4",
      WORKER_POLL_MS: "2000",
      WORKER_POLL_MAX_MS: "10000",
      // the worker needs up to 20 s to finish or hand back a job, then 3 s to close
      WORKER_SHUTDOWN_GRACE_MS: "20000",
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "30",
      // role stockai_worker, direct host; never the migration role
      DATABASE_URL: preserve(),
      STORAGE_ENDPOINT: preserve(),
      STORAGE_BUCKET: preserve(),
      STORAGE_ACCESS_KEY: preserve(),
      STORAGE_SECRET_KEY: preserve(),
    },
  });
  // Before the first `railway config apply` with this service: its role, its executor and the factory address must exist
  // (docs/deployment.md, section 5). Without them it stops at the start and says which setting is missing.
  const payments = service("payment-worker", {
    source: github("longbds0108/StockAI", { branch: "main" }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/payment-worker/Dockerfile",
      watchPatterns: ["apps/payment-worker/**", "packages/chain/**", "packages/db/**", "packages/shared/**", "pnpm-lock.yaml", ".dockerignore"],
    },
    healthcheck: "/health",
    healthcheckTimeout: 60,
    replicas: { "asia-southeast1-eqsg3a": 1 },
    env: {
      APP_ENV: "staging",
      ENABLE_ARC_TESTNET: "true",
      ARC_RPC_URL: "https://rpc.testnet.arc.io",
      DATABASE_POOL_MAX: "4",
      PAYMENT_POLL_MS: "10000",
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "30",
      // role stockai_payments, direct host
      DATABASE_URL: preserve(),
      // public addresses, the same as in the web app
      ARC_FACTORY_ADDRESS: preserve(),
      ARC_EXECUTOR_ADDRESS: preserve(),
      CIRCLE_API_KEY: preserve(),
      CIRCLE_ENTITY_SECRET: preserve(),
      CIRCLE_EXECUTOR_WALLET_ID: preserve(),
    },
  });
  return project("stockai", { variables: { ignore: ["RAILWAY_GIT_*"] }, resources: [worker, payments] });
});
