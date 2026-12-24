import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { receiveGoods, type ReceiptInput } from "@/lib/server/services/receipts";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.receive");
  return { status: 201, data: await receiveGoods(access, params.orderId, objectBody(body) as unknown as ReceiptInput, requestId) };
});
