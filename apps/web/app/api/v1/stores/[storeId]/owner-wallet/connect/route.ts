import { apiRoute } from "@/lib/server/http/route";
import { objectBody } from "@/lib/server/http/body";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { connectOwnerWallet, walletToken } from "@/lib/server/services/owner-wallet";

export const runtime = "nodejs";
type P = { storeId: string };

/** Finds or asks for the owner's wallet. Repeating it is safe: the same email always leads to the same wallet. */
export const POST = apiRoute<P>(
  async ({ actor, params, body, req, requestId }) => {
    const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
    return { data: await connectOwnerWallet(access, walletToken(req), { waiting: (objectBody(body) as { waiting?: unknown }).waiting === true }, requestId) };
  },
  { storeResponse: false },
);
