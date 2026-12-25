import { objectBody } from "@/lib/server/http/body";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { uploadEvidence } from "@/lib/server/services/disputes";
import { uploadDocument } from "@/lib/server/services/documents";
import { discardUpload, dropStagingCopy, takeStagedUpload } from "@/lib/server/services/uploads";
import { AppError } from "@stockai/shared";

export const runtime = "nodejs";
/** reads up to 10 MB from storage, checks it, and writes the accepted copy */
export const maxDuration = 60;
type P = { storeId: string; uploadId: string };

/** Finishes a large upload: the same checks and the same result as the multipart routes. */
export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "store.read");
  const staged = await takeStagedUpload(access, params.uploadId);
  try {
    const data =
      staged.purpose === "EVIDENCE"
        ? await uploadEvidence(access, { bytes: staged.bytes, fileName: staged.fileName, uploadId: staged.uploadId }, requestId)
        : await uploadDocument(access, { bytes: staged.bytes, fileName: staged.fileName, source: objectBody(body).source === "CAMERA" ? "CAMERA" : "UPLOAD", uploadId: staged.uploadId }, requestId);
    await dropStagingCopy(staged.uploadId);
    return { status: 201, data };
  } catch (err) {
    // a rejected file (type, pages, duplicate) will not be accepted later either; an outage may be retried
    if (err instanceof AppError && err.status < 500 && err.code !== "RATE_LIMITED") await discardUpload(staged.uploadId);
    throw err;
  }
});
