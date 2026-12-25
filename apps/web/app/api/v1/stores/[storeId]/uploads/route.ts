import { objectBody } from "@/lib/server/http/body";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { beginDirectUpload } from "@/lib/server/services/uploads";

export const runtime = "nodejs";
type P = { storeId: string };

/**
 * Starts a large upload: { purpose, size, contentType, fileName } → a signed URL for one file, valid 5 minutes. The URL
 * is a credential, so the response is never stored. The service checks the permission for the purpose.
 */
export const POST = apiRoute<P>(
  async ({ actor, params, body }) => {
    const access = await requireStoreAccess(actor, params.storeId, "store.read");
    const b = objectBody(body);
    return { status: 201, data: await beginDirectUpload(access, { purpose: b.purpose, size: b.size, contentType: b.contentType, fileName: b.fileName }) };
  },
  { storeResponse: false },
);
