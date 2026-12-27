import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getTreasury } from "@/lib/server/services/treasury";

export const runtime = "nodejs";

export const GET = apiRoute<{ storeId: string }>(async ({ actor, params }) => ({ data: await getTreasury(await requireStoreAccess(actor, params.storeId, "treasury.read")) }));
