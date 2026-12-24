import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { getOrder, updateDraft } from "@/lib/server/services/orders";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.read");
  return { data: await getOrder(access, params.orderId) };
});

export const PATCH = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.create");
  const version = requireIfMatchVersion(req);
  return { data: await updateDraft(access, params.orderId, version, objectBody(body) as never, { requestId }) };
});
