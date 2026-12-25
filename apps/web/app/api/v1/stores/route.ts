import type { createStoreSchema } from "@stockai/shared";
import type { z } from "zod";
import { apiRoute } from "@/lib/server/http/route";
import { createStore, listMyStores } from "@/lib/server/services/stores";

export const runtime = "nodejs";

export const GET = apiRoute(async ({ actor }) => ({ data: await listMyStores(actor) }));

export const POST = apiRoute(async ({ actor, body, requestId }) => {
  // createStore validates the request with createStoreSchema
  return { status: 201, data: await createStore(actor, body as z.input<typeof createStoreSchema>, requestId) };
});
