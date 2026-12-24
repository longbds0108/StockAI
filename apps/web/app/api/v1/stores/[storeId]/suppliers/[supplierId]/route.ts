import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { getSupplier, updateSupplier } from "@/lib/server/services/suppliers";

export const runtime = "nodejs";
type P = { storeId: string; supplierId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.read");
  return { data: await getSupplier(access, params.supplierId) };
});

export const PATCH = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.manage");
  const version = requireIfMatchVersion(req);
  return { data: await updateSupplier(access, params.supplierId, objectBody(body) as never, version, requestId) };
});
