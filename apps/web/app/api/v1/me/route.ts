import { apiRoute } from "@/lib/server/http/route";
import { listMyStores } from "@/lib/server/services/stores";

export const runtime = "nodejs";

export const GET = apiRoute(async ({ actor }) => ({
  data: { userId: actor.userId, email: actor.email, stores: await listMyStores(actor) },
}));
