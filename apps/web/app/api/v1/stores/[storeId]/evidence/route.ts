import { AppError } from "@stockai/shared";
import { DOCUMENT_LIMITS } from "@stockai/documents/web";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { uploadEvidence } from "@/lib/server/services/disputes";

export const runtime = "nodejs";
type P = { storeId: string };

/** multipart/form-data with one file. Private storage; not sent to OCR; not listed as an invoice. */
export const POST = apiRoute<P>(
  async ({ actor, params, req, requestId }) => {
    const access = await requireStoreAccess(actor, params.storeId, "order.receive");
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > DOCUMENT_LIMITS.maxBytes + 64 * 1024) throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
    if (!(req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) throw new AppError("BAD_REQUEST", "Expected multipart/form-data");
    const form = await req.formData().catch(() => {
      throw new AppError("BAD_REQUEST", "Malformed upload");
    });
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION_FAILED", "A file is required", [{ path: "file", message: "Required" }]);
    if (file.size > DOCUMENT_LIMITS.maxBytes) throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { status: 201, data: await uploadEvidence(access, { bytes, fileName: file.name || "bang-chung" }, requestId) };
  },
  { rawBody: true },
);
