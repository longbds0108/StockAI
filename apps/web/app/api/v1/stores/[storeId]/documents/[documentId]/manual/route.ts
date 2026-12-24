import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { startManualEntry } from "@/lib/server/services/documents";

export const runtime = "nodejs";
type P = { storeId: string; documentId: string };

export const POST = apiRoute<P>(async ({ actor, params, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "document.upload");
  return { data: await startManualEntry(access, params.documentId, requestId) };
});
