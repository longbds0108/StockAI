import { askAssistantSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { askAssistant } from "@/lib/server/services/assistant";

export const runtime = "nodejs";
// two tries of 25 s at most
export const maxDuration = 60;
type P = { storeId: string };

/** Asks the read-only assistant. The answer is not stored, so it is not replayed: a repeat asks again. */
export const POST = apiRoute<P>(
  async ({ actor, params, body, requestId }) => {
    const access = await requireStoreAccess(actor, params.storeId, "forecast.read");
    return { data: await askAssistant(access, askAssistantSchema.parse(body), requestId) };
  },
  { storeResponse: false },
);
