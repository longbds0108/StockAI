import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { grossProfitSummary } from "@/lib/server/services/finance";
import { periodOf } from "@/lib/server/services/finance-period";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "finance.read");
  return { data: await grossProfitSummary(access, await periodOf(access, url.searchParams)) };
});
