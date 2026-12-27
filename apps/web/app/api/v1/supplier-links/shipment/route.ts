import { authorizeLink } from "@/lib/server/http/link-token";
import { publicRoute } from "@/lib/server/http/route";
import { declareShipment } from "@/lib/server/services/supplier-escrow";

export const runtime = "nodejs";

/** Keeps what the supplier says about the shipment and returns the hash they then sign on the chain. */
export const POST = publicRoute(async ({ req, body, requestId }) => ({ status: 201, data: await declareShipment(await authorizeLink(req), (body ?? {}) as { trackingNumber?: unknown; note?: unknown }, requestId) }));
