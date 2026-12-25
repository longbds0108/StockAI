import { productCostSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { setProductCost } from "@/lib/server/services/costs";
import { productCostSummary } from "@/lib/server/services/finance";

export const runtime = "nodejs";
type P = { storeId: string; productId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "finance.read");
  return { data: await productCostSummary(access, params.productId) };
});

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "finance.manage");
  return { data: await setProductCost(access, params.productId, productCostSchema.parse(body), requestId) };
});
