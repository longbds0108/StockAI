import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { resolveDispute } from "@/lib/server/services/disputes";

export const runtime = "nodejs";
type P = { storeId: string; disputeId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.approve");
  return { data: await resolveDispute(access, params.disputeId, { resolutionNote: objectBody(body).resolutionNote }, requestId) };
});
