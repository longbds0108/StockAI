import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { dispatchOrder } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.receive");
  return { data: await dispatchOrder(access, params.orderId, { requestId }) };
});
