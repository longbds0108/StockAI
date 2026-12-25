import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { reviseOrder } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/** Back to a draft: the approval ends, the order can be changed and must be approved again. */
export const POST = apiRoute<P>(async ({ req, actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.create");
  return { data: await reviseOrder(access, params.orderId, String(objectBody(body).reason ?? ""), requireIfMatchVersion(req), { requestId }) };
});
