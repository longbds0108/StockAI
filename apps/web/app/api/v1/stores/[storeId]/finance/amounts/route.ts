import { saleAmountSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { setSaleAmount } from "@/lib/server/services/finance";

export const runtime = "nodejs";
type P = { storeId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "finance.manage");
  return { data: await setSaleAmount(access, saleAmountSchema.parse(body), requestId) };
});
