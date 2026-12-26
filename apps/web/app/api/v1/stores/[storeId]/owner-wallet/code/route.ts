import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { sendWalletCode, walletCodeSchema } from "@/lib/server/services/owner-wallet";

export const runtime = "nodejs";
type P = { storeId: string };

/** Circle emails a code to the signed-in owner. The answer holds one-time tokens, so it is never kept for a replay. */
export const POST = apiRoute<P>(
  async ({ actor, params, body }) => ({ data: await sendWalletCode(await requireStoreAccess(actor, params.storeId, "treasury.manage"), walletCodeSchema.parse(body)) }),
  { storeResponse: false },
);
