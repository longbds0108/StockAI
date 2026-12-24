import { confirmDocumentSchema } from "@stockai/shared";
import { apiRoute, requireIfMatchVersion } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { confirmDocument } from "@/lib/server/services/documents";

export const runtime = "nodejs";
type P = { storeId: string; documentId: string };

/** The only path from a document to stock: RECEIPT movements, once (If-Match + idempotency key). */
export const POST = apiRoute<P>(async ({ actor, params, body, req, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "extraction.confirm");
  const version = requireIfMatchVersion(req);
  return { status: 201, data: await confirmDocument(access, params.documentId, confirmDocumentSchema.parse(body), version, requestId) };
});
