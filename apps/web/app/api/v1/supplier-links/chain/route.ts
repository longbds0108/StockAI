import { authorizeLink } from "@/lib/server/http/link-token";
import { publicRoute } from "@/lib/server/http/route";
import { refreshSupplierEscrow } from "@/lib/server/services/supplier-escrow";

export const runtime = "nodejs";

/** Reads the escrow from the chain now, after the supplier's own transaction. */
export const POST = publicRoute(async ({ req }) => ({ data: await refreshSupplierEscrow(await authorizeLink(req)) }));
