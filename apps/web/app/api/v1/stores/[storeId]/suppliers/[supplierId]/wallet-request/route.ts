import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createWalletRequest } from "@/lib/server/services/supplier-wallet";

export const runtime = "nodejs";

/** A one-time link through which the supplier proves a payout address. Never stored: it holds a secret. */
export const POST = apiRoute<{ storeId: string; supplierId: string }>(async ({ actor, params, requestId }) => ({
  status: 201,
  data: await createWalletRequest(await requireStoreAccess(actor, params.storeId, "supplier.verifyPayout"), params.supplierId, requestId),
}), { storeResponse: false });
