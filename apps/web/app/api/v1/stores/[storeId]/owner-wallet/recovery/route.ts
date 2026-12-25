import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { objectBody } from "@/lib/server/http/body";
import { confirmRecoveryDrill, confirmRecoveryKey, linkOwnerWalletSchema } from "@/lib/server/services/owner-wallet";

export const runtime = "nodejs";
type P = { storeId: string };

/** Step 1: the recovery key is an owner of the wallet, as the chain says. Only its public address is sent. */
export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  await confirmRecoveryKey(await requireStoreAccess(actor, params.storeId, "treasury.manage"), objectBody(body) as { recoveryAddress: unknown }, requestId);
  return { data: { ok: true } };
}, { storeResponse: false });

/** Step 2: a passkey that was added with the recovery key signs a challenge. */
export const PUT = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  await confirmRecoveryDrill(await requireStoreAccess(actor, params.storeId, "treasury.manage"), linkOwnerWalletSchema.omit({ address: true }).parse(body), requestId);
  return { data: { ok: true } };
}, { storeResponse: false });
