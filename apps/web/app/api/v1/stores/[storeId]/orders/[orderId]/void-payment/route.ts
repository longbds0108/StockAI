import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { voidPayment } from "@/lib/server/services/payments";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** Takes back a payment recorded by mistake; both rows stay. */
export const POST = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "payment.record");
  return { status: 201, data: await voidPayment(access, params.orderId, requireIfMatchVersion(req), objectBody(body), requestId) };
});
