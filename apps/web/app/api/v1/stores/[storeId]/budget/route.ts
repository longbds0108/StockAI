import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getBudget, setBudget } from "@/lib/server/services/budget";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => ({ data: await getBudget(await requireStoreAccess(actor, params.storeId, "finance.read")) }));
export const PUT = apiRoute<P>(async ({ actor, params, body, requestId }) => ({
  data: await setBudget(await requireStoreAccess(actor, params.storeId, "order.approve"), body as Parameters<typeof setBudget>[1], requestId),
}));
