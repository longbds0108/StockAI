import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { syncStoreCosts } from "@/lib/server/services/costs";

export const runtime = "nodejs";
export const maxDuration = 60;
type P = { storeId: string };

export const POST = apiRoute<P>(async ({ actor, params, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "finance.manage");
  return { data: await syncStoreCosts(access, requestId) };
});
