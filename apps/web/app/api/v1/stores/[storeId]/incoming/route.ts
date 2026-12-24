import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listIncoming } from "@/lib/server/services/receipts";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.read");
  return { data: await listIncoming(access) };
});
