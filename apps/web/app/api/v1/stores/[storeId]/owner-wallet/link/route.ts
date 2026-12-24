import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { linkOwnerWallet, linkOwnerWalletSchema } from "@/lib/server/services/owner-wallet";

export const runtime = "nodejs";
type P = { storeId: string };

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "treasury.manage");
  return { data: await linkOwnerWallet(access, linkOwnerWalletSchema.parse(body), requestId) };
});
