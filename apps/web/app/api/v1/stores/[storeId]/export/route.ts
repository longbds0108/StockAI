import { fileRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { exportStore } from "@/lib/server/services/store-export";

export const runtime = "nodejs";
type P = { storeId: string };

/** The store's own data as one file, for the owner. */
export const GET = fileRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "members.manage");
  return { body: await exportStore(access), contentType: "application/json", fileName: `stockai-${new Date().toISOString().slice(0, 10)}.json` };
});
