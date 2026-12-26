import { apiRoute } from "@/lib/server/http/route";
import { objectBody } from "@/lib/server/http/body";
import { openDemoStore } from "@/lib/server/services/demo-store";

export const runtime = "nodejs";
// three weeks of sample sales go through the normal services, one day after the other
export const maxDuration = 60;

export const POST = apiRoute(async ({ actor, body, requestId }) => {
  const b = objectBody(body);
  return { status: 201, data: await openDemoStore(actor, String(b.language ?? "en"), String(b.timezone ?? "UTC"), requestId) };
});
