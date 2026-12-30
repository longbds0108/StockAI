import { DOCUMENT_LIMITS } from "@stockai/documents/web";
import { AppError, logEvent, safeErrorMessage } from "@stockai/shared";

/** Reads one file from a multipart/form-data request. The real type of the file is checked later, from its bytes. */
export async function readUpload(req: Request, requestId: string): Promise<{ form: FormData; bytes: Uint8Array; fileName: string }> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > DOCUMENT_LIMITS.maxBytes + 64 * 1024) throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
  if (!(req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) throw new AppError("BAD_REQUEST", "Expected multipart/form-data");
  const form = await req.formData().catch((e: unknown) => {
    logEvent("warn", "upload.unreadable", { requestId, declared, detail: `${safeErrorMessage(e)} ${e instanceof Error && e.cause ? safeErrorMessage(e.cause) : ""}` });
    throw new AppError("BAD_REQUEST", "Malformed upload");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new AppError("VALIDATION_FAILED", "A file is required", [{ path: "file", message: "Required" }]);
  if (file.size > DOCUMENT_LIMITS.maxBytes) throw new AppError("FILE_TOO_LARGE", "File is too large", { reason: "TOO_LARGE" });
  return { form, bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name };
}
