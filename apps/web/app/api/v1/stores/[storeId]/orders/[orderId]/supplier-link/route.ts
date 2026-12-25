import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { createSupplierLink, revokeSupplierLinks } from "@/lib/server/services/supplier-links";

export const runtime = "nodejs";
type P = { storeId: string; orderId: string };

/**
 * Creates the one live confirmation link. The URL (token) is returned once; only its hash is stored. The response is
 * not kept for idempotent replay, because it would keep the raw token in the database. Repeating the request is safe:
 * it creates a new link and revokes the previous one.
 */
export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.supplierLink");
  return { status: 201, data: await createSupplierLink(access, params.orderId, objectBody(body) as never, requestId) };
}, { storeResponse: false });

export const DELETE = apiRoute<P>(async ({ actor, params, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.supplierLink");
  return { data: await revokeSupplierLinks(access, params.orderId, requestId) };
});
