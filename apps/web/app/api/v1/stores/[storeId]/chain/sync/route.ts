import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { syncTreasury } from "@/lib/server/services/treasury";

export const runtime = "nodejs";

/** Reads new events and balances from the chain now. */
export const POST = apiRoute<{ storeId: string }>(async ({ actor, params }) => ({ data: await syncTreasury(await requireStoreAccess(actor, params.storeId, "order.read")) }), { storeResponse: false });
