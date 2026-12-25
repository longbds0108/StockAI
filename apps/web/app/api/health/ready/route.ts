import { readiness } from "@/lib/server/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Readiness for monitors: 200 when this instance can serve requests, 503 with the failing check otherwise. */
export async function GET() {
  const { ready, checks, worker } = await readiness();
  return Response.json({ status: ready ? "ready" : "not_ready", checks, worker }, { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } });
}
