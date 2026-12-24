import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";

/** Regression: timestamps must survive app → DB → app and agree with the DB clock, whatever the server TimeZone is. */
describe("timestamptz round trip", () => {
  it("runs the session in UTC", async () => {
    const [row] = await getDb().$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
    expect(row?.tz).toBe("UTC");
  });

  it("reads DB now() as the real current time", async () => {
    const [row] = await getDb().$queryRaw<{ n: Date }[]>`SELECT now() AS n`;
    expect(Math.abs(row!.n.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("stores an app Date as the same instant", async () => {
    const d = new Date("2026-12-24T08:00:00.000Z");
    const [row] = await getDb().$queryRaw<{ iso: string }[]>`SELECT to_char(${d}::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS iso`;
    expect(row?.iso).toBe("2026-12-24T08:00:00");
  });
});
