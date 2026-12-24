import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { createOrderFromForecast } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.create");
  const b = objectBody(body);
  return { status: 201, data: await createOrderFromForecast(access, { supplierId: String(b.supplierId ?? ""), quoteId: String(b.quoteId ?? "") }, { requestId }) };
});
