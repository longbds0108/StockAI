import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { listCatalog, listPriceHistory, upsertCatalogPrice } from "@/lib/server/services/suppliers";

export const runtime = "nodejs";
type P = { storeId: string; supplierId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.read");
  const productId = url.searchParams.get("productId");
  if (url.searchParams.get("history") === "1") {
    return { data: await listPriceHistory(access, params.supplierId, productId ?? undefined) };
  }
  return { data: await listCatalog(access, params.supplierId) };
});

export const PUT = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.manage");
  return { data: await upsertCatalogPrice(access, params.supplierId, objectBody(body) as never, requestId) };
});
