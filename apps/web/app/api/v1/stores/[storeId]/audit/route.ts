import { paginationSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listAudit } from "@/lib/server/services/audit";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "audit.read");
  const q = paginationSchema.parse(Object.fromEntries(url.searchParams));
  const { items, nextCursor } = await listAudit(access, q);
  return { data: items, nextCursor };
});
