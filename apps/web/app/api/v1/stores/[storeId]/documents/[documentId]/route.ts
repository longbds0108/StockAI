import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getDocument } from "@/lib/server/services/documents";

export const runtime = "nodejs";
type P = { storeId: string; documentId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.read");
  return { data: await getDocument(access, params.documentId) };
});
