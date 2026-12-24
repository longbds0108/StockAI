import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { compareQuotes } from "@/lib/server/services/quotes";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "supplier.read");
  const productIds = (url.searchParams.get("productIds") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const qty = Number(url.searchParams.get("qty") ?? "1");
  return { data: await compareQuotes(access, productIds, qty) };
});
