import { DOCUMENT_SOURCES } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { readUpload } from "@/lib/server/http/upload";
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
    const { form, bytes, fileName } = await readUpload(req, requestId);
    const rawSource = String(form.get("source") ?? "UPLOAD");
    const source = (DOCUMENT_SOURCES as readonly string[]).includes(rawSource) ? (rawSource as "UPLOAD" | "CAMERA") : "UPLOAD";
    return { status: 201, data: await uploadDocument(access, { bytes, fileName: fileName || "chung-tu", source }, requestId) };
  },
  { rawBody: true },
);
