import { apiRoute } from "@/lib/server/http/route";
import { readUpload } from "@/lib/server/http/upload";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { uploadEvidence } from "@/lib/server/services/disputes";

export const runtime = "nodejs";
type P = { storeId: string };

/** multipart/form-data with one file. Private storage; not sent to OCR; not listed as an invoice. */
export const POST = apiRoute<P>(
  async ({ actor, params, req, requestId }) => {
    const access = await requireStoreAccess(actor, params.storeId, "order.receive");
    const { bytes, fileName } = await readUpload(req, requestId);
    return { status: 201, data: await uploadEvidence(access, { bytes, fileName: fileName || "bang-chung" }, requestId) };
  },
  { rawBody: true },
);
