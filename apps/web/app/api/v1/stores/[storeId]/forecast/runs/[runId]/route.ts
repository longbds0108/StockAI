import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getRunStatus } from "@/lib/server/services/forecast";

export const runtime = "nodejs";
type P = { storeId: string; runId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "forecast.read");
  return { data: await getRunStatus(access, params.runId) };
});
