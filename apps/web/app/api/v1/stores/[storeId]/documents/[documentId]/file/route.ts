import { fileRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { readDocumentFile } from "@/lib/server/services/documents";

export const runtime = "nodejs";
type P = { storeId: string; documentId: string };

/** The original invoice, only to members of its store; never a public or static URL. */
export const GET = fileRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.read");
  const f = await readDocumentFile(access, params.documentId);
  return { body: f.bytes, contentType: f.contentType, fileName: f.fileName };
});
