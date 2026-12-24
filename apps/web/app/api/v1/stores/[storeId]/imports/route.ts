import { importFileSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { applyImport, listImportBatches } from "@/lib/server/services/imports";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "import.run");
  return { data: await listImportBatches(access) };
});

/** Applies a validated CSV in one transaction. Re-parses on the server; any row error rejects the whole file. */
export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "import.run");
  return { status: 201, data: await applyImport(access, importFileSchema.parse(body), requestId) };
});
