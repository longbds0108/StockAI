import { getDb } from "@/lib/server/db";
import { getEnv } from "@/lib/server/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Readiness: config valid and database reachable. Chain/Redis checks join in later milestones. */
export async function GET() {
  const checks: Record<string, "ok" | "fail"> = { config: "ok", database: "ok" };
  try {
    getEnv();
  } catch {
    checks.config = "fail";
  }
  if (checks.config === "ok") {
    try {
      await getDb().$queryRaw`SELECT 1`;
    } catch {
      checks.database = "fail";
    }
  } else {
    checks.database = "fail";
  }
  const ready = Object.values(checks).every((v) => v === "ok");
  return Response.json({ status: ready ? "ready" : "not_ready", checks }, { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } });
}
