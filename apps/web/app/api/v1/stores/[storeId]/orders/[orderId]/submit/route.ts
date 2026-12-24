import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { submitOrder } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.submit");
  return { data: await submitOrder(access, params.orderId, requireIfMatchVersion(req), { requestId }) };
});
