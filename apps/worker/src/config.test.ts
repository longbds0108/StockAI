import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadLocalEnv, readConfig } from "./config";

const r2 = { STORAGE_DRIVER: "r2", STORAGE_ENDPOINT: "https://acc.r2.cloudflarestorage.com", STORAGE_BUCKET: "b", STORAGE_ACCESS_KEY: "ak-value", STORAGE_SECRET_KEY: "sk-value" };
const hosted = { RAILWAY_ENVIRONMENT_NAME: "staging", PORT: "8080", DATABASE_URL: "postgresql://w:pw-value@h/db", ...r2 };

describe("worker configuration", () => {
  it("local defaults: both kinds of job, one OCR engine, health closed", () => {
    expect(readConfig({ DATABASE_URL: "postgresql://localhost/x" })).toMatchObject({ jobs: { ocr: true, forecast: true }, ocrConcurrency: 1, healthPort: 0, healthHost: "127.0.0.1", hosted: false });
  });

  it("on Railway: uses PORT, listens for the platform's probe, needs R2", () => {
    expect(readConfig(hosted)).toMatchObject({ hosted: true, healthPort: 8080, healthHost: "::" });
    expect(() => readConfig({ ...hosted, STORAGE_DRIVER: "local" })).toThrow(/STORAGE_DRIVER must be r2/);
  });

  it.each(["CIRCLE_API_KEY", "CIRCLE_ENTITY_SECRET", "AUTH_SECRET", "GOOGLE_CLIENT_SECRET", "RESEND_API_KEY", "DIRECT_URL"])("refuses to start hosted while holding %s, without printing it", (name) => {
    let msg = "";
    try {
      readConfig({ ...hosted, [name]: "top-secret-value" });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain(name);
    expect(msg).not.toMatch(/top-secret-value|pw-value|sk-value/);
  });

  it("limits concurrency and rejects unknown jobs", () => {
    expect(readConfig({ ...hosted, WORKER_CONCURRENCY: "99" }).ocrConcurrency).toBe(4);
    expect(readConfig({ ...hosted, WORKER_CONCURRENCY: "abc" }).ocrConcurrency).toBe(1);
    expect(() => readConfig({ ...hosted, WORKER_JOBS: "ocr,payments" })).toThrow(/ocr, forecast and reconcile only/);
  });

  it("takes only its own settings from the shared .env, and never overrides the platform", () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "stockai-env-")), ".env");
    writeFileSync(file, "DATABASE_URL=postgresql://from-file/x\nCIRCLE_API_KEY=nope\nAUTH_SECRET=nope\nWORKER_POLL_MS=700\n");
    const env: NodeJS.ProcessEnv = { WORKER_POLL_MS: "900" } as never;
    loadLocalEnv(file, env);
    expect(env).toEqual({ WORKER_POLL_MS: "900", DATABASE_URL: "postgresql://from-file/x" });
  });
});
