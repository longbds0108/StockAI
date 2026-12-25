import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { reconcilePayment } from "@/lib/server/services/payments";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** A person compared what was paid with what the order came to. */
export const POST = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "payment.record");
  return { status: 201, data: await reconcilePayment(access, params.orderId, requireIfMatchVersion(req), objectBody(body), requestId) };
});
