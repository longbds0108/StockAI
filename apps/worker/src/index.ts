import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createPrismaClient } from "@stockai/db";
import { createStorage, defaultProviders, drainJobs, type JobDeps } from "@stockai/documents";

/**
 * Background worker (spec §2): drains the outbox. Runs as its own Node process, never inside a
 * web request. `--once` drains what is due and exits (CI/tests); otherwise it polls.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../.env"), quiet: true });

const once = process.argv.includes("--once");
const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 2000);
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[worker] DATABASE_URL is not set");
  process.exit(1);
}

const providers = defaultProviders();
const deps: JobDeps = {
  db: createPrismaClient(url),
  storage: createStorage(),
  providers,
  // structured, no document content or secrets in logs
  log: (msg, meta) => console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...meta })),
};

let stopping = false;
async function shutdown() {
  stopping = true;
  health?.close();
  for (const p of providers) await (p as { close?: () => Promise<void> }).close?.();
  await deps.db.$disconnect();
}
process.on("SIGINT", () => void shutdown().then(() => process.exit(0)));
process.on("SIGTERM", () => void shutdown().then(() => process.exit(0)));

// optional liveness endpoint (process managers, the E2E harness); reports nothing about data
const healthPort = Number(process.env.WORKER_HEALTH_PORT || 0);
const health = healthPort
  ? createServer((req, res) => {
      res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" });
      res.end(req.url === "/health" ? '{"ok":true}' : "{}");
    }).listen(healthPort, "127.0.0.1")
  : null;

console.log(JSON.stringify({ msg: "worker.start", mode: once ? "once" : "poll", storage: deps.storage.driver }));
if (once) {
  const results = await drainJobs(deps);
  console.log(JSON.stringify({ msg: "worker.drained", results }));
  await shutdown();
} else {
  while (!stopping) {
    try {
      const results = await drainJobs(deps, 10);
      if (results.length === 0) await new Promise((r) => setTimeout(r, POLL_MS));
    } catch (err) {
      console.error(JSON.stringify({ msg: "worker.loop_error", error: String((err as Error)?.message ?? err).slice(0, 300) }));
      await new Promise((r) => setTimeout(r, POLL_MS * 5));
    }
  }
}
