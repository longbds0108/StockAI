import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { reconcileTreasury } from "@/lib/server/services/treasury";

export const runtime = "nodejs";

/** Compares the chain with the database. Reports differences and changes nothing. */
export const POST = apiRoute<{ storeId: string }>(async ({ actor, params }) => ({ data: await reconcileTreasury(await requireStoreAccess(actor, params.storeId, "treasury.read")) }), { storeResponse: false });
