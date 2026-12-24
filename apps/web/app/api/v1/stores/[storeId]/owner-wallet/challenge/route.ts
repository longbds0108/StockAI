import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { startOwnerWalletLink } from "@/lib/server/services/owner-wallet";

export const runtime = "nodejs";
type P = { storeId: string };

/** A fresh, short-lived challenge for the passkey signature. Each call must be new, so it is not replayed from storage. */
export const POST = apiRoute<P>(
  async ({ actor, params }) => {
    const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
    return { data: await startOwnerWalletLink(access) };
  },
  { storeResponse: false },
);
