import { updateStoreSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getStore, updateStore } from "@/lib/server/services/stores";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "store.read");
  return { data: await getStore(access) };
});

export const PATCH = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "store.update");
  return { data: await updateStore(access, updateStoreSchema.parse(body), requestId) };
});
