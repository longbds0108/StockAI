import { z } from "zod";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { CONFIDENCE_CODES, getStoreForecast, OUTCOME_CODES, RISK_CODES, SORT_KEYS } from "@/lib/server/services/forecast";

export const runtime = "nodejs";
type P = { storeId: string };

/** comma-separated list of known codes, e.g. risk=STOCKOUT,HIGH */
const codes = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .max(200)
    .optional()
    .transform((s) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(values)).max(values.length).optional());

const listQuery = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(120).optional(),
  risk: codes(RISK_CODES),
  outcome: codes(OUTCOME_CODES),
  confidence: codes(CONFIDENCE_CODES),
  orderRecommended: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  sort: z.enum(SORT_KEYS).default("risk"),
  dir: z.enum(["asc", "desc"]).default("asc"),
});

/**
 * Overview of the latest run (counts and demand totals over every product) plus one page of items.
 * The list is paged on the server: at most 100 items per response.
 */
export const GET = apiRoute<P>(async ({ actor, params, url }) => {
  const access = await requireStoreAccess(actor, params.storeId, "forecast.read");
  const q = listQuery.parse(Object.fromEntries(url.searchParams));
  return { data: await getStoreForecast(access, q) };
});
