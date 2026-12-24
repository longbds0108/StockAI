import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { closeOrder } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.cancel");
  const note = objectBody(body).note;
  return { data: await closeOrder(access, params.orderId, typeof note === "string" ? note : null, { requestId }) };
});
