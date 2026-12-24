import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { rejectOrder } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.reject");
  return { data: await rejectOrder(access, params.orderId, String(objectBody(body).reason ?? ""), { requestId }) };
});
