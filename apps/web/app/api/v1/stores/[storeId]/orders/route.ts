import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { createOrder, listOrders } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.read");
  return { data: await listOrders(access, { status: url.searchParams.get("status") ?? undefined, supplierId: url.searchParams.get("supplierId") ?? undefined, limit: Number(url.searchParams.get("limit") ?? 50) }) };
});

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.create");
  return { status: 201, data: await createOrder(access, objectBody(body) as never, { requestId }) };
});
