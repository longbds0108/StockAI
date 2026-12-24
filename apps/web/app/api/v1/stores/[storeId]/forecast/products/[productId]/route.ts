import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getProductForecast } from "@/lib/server/services/forecast";

export const runtime = "nodejs";
type P = { storeId: string; productId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "forecast.read");
  return { data: await getProductForecast(access, params.productId) };
});
