import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listDisputes } from "@/lib/server/services/disputes";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.read");
  const status = url.searchParams.get("status");
  return { data: await listDisputes(access, { status: status === "OPEN" || status === "RESOLVED" ? status : undefined }) };
});
