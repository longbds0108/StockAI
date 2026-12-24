import { documentDraftSchema } from "@stockai/shared";
import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { saveDraft } from "@/lib/server/services/documents";

export const runtime = "nodejs";
type P = { storeId: string; documentId: string };

/** Save review edits. If-Match: the draft version the reviewer loaded. */
export const PATCH = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "document.upload");
  const version = requireIfMatchVersion(req);
  return { data: await saveDraft(access, params.documentId, documentDraftSchema.parse(body), version, requestId) };
});
