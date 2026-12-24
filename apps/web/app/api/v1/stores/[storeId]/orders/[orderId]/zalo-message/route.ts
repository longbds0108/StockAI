import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { orderZaloText } from "@/lib/server/services/supplier-links";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.read");
  return { data: { text: await orderZaloText(access, params.orderId) } };
});
