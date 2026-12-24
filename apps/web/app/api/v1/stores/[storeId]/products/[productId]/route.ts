import { updateProductSchema } from "@stockai/shared";
import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getProduct, updateProduct } from "@/lib/server/services/products";

export const runtime = "nodejs";
type P = { storeId: string; productId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "product.read");
  return { data: await getProduct(access, params.productId) };
});

export const PATCH = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "product.update");
  const version = requireIfMatchVersion(req);
  return { data: await updateProduct(access, params.productId, version, updateProductSchema.parse(body), requestId) };
});
