import { createStoreSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { createStore, listMyStores } from "@/lib/server/services/stores";

export const runtime = "nodejs";

export const GET = apiRoute(async ({ actor }) => ({ data: await listMyStores(actor) }));

export const POST = apiRoute(async ({ actor, body, requestId }) => {
  const input = createStoreSchema.parse(body);
  return { status: 201, data: await createStore(actor, input, requestId) };
});
