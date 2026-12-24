import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { resumeOrderReview } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** Owner/manager resumes receiving after a review (NEEDS_REVIEW -> PARTIALLY_RECEIVED). If-Match required. */
export const POST = apiRoute<P>(async ({ actor, params, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.cancel");
  const version = requireIfMatchVersion(req);
  return { data: await resumeOrderReview(access, params.orderId, version, { requestId }) };
});
