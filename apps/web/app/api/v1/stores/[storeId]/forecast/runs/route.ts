import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { requestForecastRun } from "@/lib/server/services/forecast";

export const runtime = "nodejs";
type P = { storeId: string };

/** Queues a recalculation; the worker computes it. 202: accepted, not finished. */
export const POST = apiRoute<P>(
  async ({ actor, params, requestId }) => {
    const access = await requireStoreAccess(actor, params.storeId, "forecast.run");
    const r = await requestForecastRun(access, requestId);
    return { status: 202, data: r };
  },
);
