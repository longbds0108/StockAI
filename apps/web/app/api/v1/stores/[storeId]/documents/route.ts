import { AppError, DOCUMENT_SOURCES } from "@stockai/shared";
import { DOCUMENT_LIMITS } from "@stockai/documents/web";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listDocuments, uploadDocument } from "@/lib/server/services/documents";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "inventory.read");
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 30) || 30, 1), 100);
  const r = await listDocuments(access, { limit, cursor: url.searchParams.get("cursor") ?? undefined });
  return { data: r.items, nextCursor: r.nextCursor };
});

/**
 * multipart/form-data: file, source (UPLOAD|CAMERA). Idempotent by content: the same bytes in the
 * same store return DOCUMENT_DUPLICATE with the existing id instead of a second document.
 */
export const POST = apiRoute<P>(
  async ({ actor, params, req, requestId }) => {
    const access = await requireStoreAccess(actor, params.storeId, "document.upload");
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > DOCUMENT_LIMITS.maxBytes + 64 * 1024) throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
    if (!(req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) throw new AppError("BAD_REQUEST", "Expected multipart/form-data");
    const form = await req.formData().catch(() => {
      throw new AppError("BAD_REQUEST", "Malformed upload");
    });
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION_FAILED", "A file is required", [{ path: "file", message: "Required" }]);
    if (file.size > DOCUMENT_LIMITS.maxBytes) throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
    const rawSource = String(form.get("source") ?? "UPLOAD");
    const source = (DOCUMENT_SOURCES as readonly string[]).includes(rawSource) ? (rawSource as "UPLOAD" | "CAMERA") : "UPLOAD";
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { status: 201, data: await uploadDocument(access, { bytes, fileName: file.name || "chung-tu", source }, requestId) };
  },
  { rawBody: true },
);
