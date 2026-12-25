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
