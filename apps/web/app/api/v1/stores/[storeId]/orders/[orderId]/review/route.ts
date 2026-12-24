import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { flagOrderForReview } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** Owner/manager puts a partly received order under review (PARTIALLY_RECEIVED -> NEEDS_REVIEW). If-Match required. */
export const POST = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.cancel");
  const version = requireIfMatchVersion(req);
  const reason = objectBody(body).reason;
  return { data: await flagOrderForReview(access, params.orderId, typeof reason === "string" ? reason : "", version, { requestId }) };
});
