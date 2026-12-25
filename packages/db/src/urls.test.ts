import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeUrl, isPooledUrl, migrationUrl } from "./urls";

const POOLED = "postgresql://web:pw@ep-cool-1-pooler.ap-southeast-1.aws.neon.tech/stockai?sslmode=require";
const DIRECT = "postgresql://owner:pw2@ep-cool-1.ap-southeast-1.aws.neon.tech/stockai?sslmode=require";
const LOCAL = "postgresql://me@localhost:5432/stockai_test";

describe("connection strings", () => {
  it("migrations use DIRECT_URL, and DATABASE_URL when it is the only one", () => {
    expect(migrationUrl({ DATABASE_URL: POOLED, DIRECT_URL: DIRECT })).toBe(DIRECT);
    expect(migrationUrl({ DATABASE_URL: LOCAL })).toBe(LOCAL);
    expect(migrationUrl({})).toBeUndefined();
  });
  it("a pooled URL is refused for migrations", () => {
    expect(() => migrationUrl({ DATABASE_URL: POOLED })).toThrow(/direct connection/);
  });
  it("a test run that overrides only DATABASE_URL can never migrate the database in DIRECT_URL", () => {
    expect(() => migrationUrl({ DATABASE_URL: LOCAL, DIRECT_URL: DIRECT })).toThrow(/different databases/);
    expect(() => migrationUrl({ DATABASE_URL: POOLED, DIRECT_URL: DIRECT.replace("/stockai", "/other") })).toThrow(/different databases/);
  });
  it("error text and descriptions never hold a user or password", () => {
    expect(describeUrl(POOLED)).toBe("ep-cool-1-pooler.ap-southeast-1.aws.neon.tech/stockai");
    try {
      migrationUrl({ DATABASE_URL: LOCAL, DIRECT_URL: DIRECT });
    } catch (e) {
      expect(String(e)).not.toMatch(/pw2|owner/);
    }
  });
  it("recognizes Neon's pooled host", () => {
    expect(isPooledUrl(POOLED)).toBe(true);
    expect(isPooledUrl(DIRECT)).toBe(false);
  });
});

describe("Prisma commands with only the pooled URL, as on Vercel", () => {
  const prisma = (...args: string[]) => {
    const r = spawnSync("pnpm", ["exec", "prisma", ...args], { cwd: path.resolve(import.meta.dirname, ".."), encoding: "utf8", env: { ...process.env, DATABASE_URL: POOLED, DIRECT_URL: "" } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  it("generate works at install time; migrate refuses before it connects", () => {
    expect(prisma("generate").code).toBe(0);
    const m = prisma("migrate", "status");
    expect(m.code).not.toBe(0);
    expect(m.out).toContain("direct connection");
    expect(m.out).not.toContain("web:pw");
  }, 60_000);
});
