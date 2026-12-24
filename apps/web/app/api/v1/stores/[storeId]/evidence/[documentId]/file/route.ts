import { fileRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { readEvidence } from "@/lib/server/services/disputes";

export const runtime = "nodejs";
type P = { storeId: string; documentId: string };

export const GET = fileRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "order.read");
  const f = await readEvidence(access, params.documentId);
  return { body: f.bytes, contentType: f.contentType, fileName: f.fileName };
});
