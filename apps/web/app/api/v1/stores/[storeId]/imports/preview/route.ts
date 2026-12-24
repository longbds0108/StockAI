import { importFileSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { previewImport } from "@/lib/server/services/imports";

export const runtime = "nodejs";
type P = { storeId: string };

/** Parses and validates a CSV without writing anything; the response is not stored for replay. */
export const POST = apiRoute<P>(
  async ({ actor, params, body }) => {
    const access = await requireStoreAccess(actor, params.storeId, "import.run");
    return { data: await previewImport(access, importFileSchema.parse(body)) };
  },
  { storeResponse: false },
);
