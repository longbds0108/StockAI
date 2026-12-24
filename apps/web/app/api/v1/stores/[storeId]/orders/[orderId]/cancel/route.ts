import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { cancelOrder } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.cancel");
  return { data: await cancelOrder(access, params.orderId, String(objectBody(body).reason ?? ""), requireIfMatchVersion(req), { requestId }) };
});
