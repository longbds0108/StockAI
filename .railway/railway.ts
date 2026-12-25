import { defineRailway, github, preserve, project, service } from "railway/iac";

/**
 * Railway runs one service: the background worker (ADR-004). The web app is on Vercel and the database on Neon.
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
      WORKER_JOBS: "ocr,forecast",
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
  return project("stockai", { variables: { ignore: ["RAILWAY_GIT_*"] }, resources: [worker] });
});
