import { randomUUID } from "node:crypto";
import { activeRun, lockForecastQueue, queueOrReuseRun, staleAgainst } from "@stockai/forecast/db";
import { Prisma } from "@stockai/db";
import { buildSeries, localToday, METHOD_LABEL, type InferredPeriod, type SalesRow, type SourceName } from "@stockai/forecast";
import { AppError } from "@stockai/shared";
import { getDb } from "../db";
import { hitRateLimit } from "../rate-limit";
import type { StoreAccess } from "../permissions/access";
import { latestForecast, storeRecord } from "../store-records";
import { amountOut } from "../procurement/money";
import { recordAudit } from "./audit";

/**
 * Forecast read and request services. Reads show the latest DONE run; a request only queues a run.
 * The worker computes it (see packages/forecast/src/job.ts). Results are never edited here.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const RUNS_PER_HOUR = 12;

export type ForecastItemDto = Awaited<ReturnType<typeof toItem>>;

function toItem(r: {
  productId: string;
  outcome: string;
  method: string;
  confidence: string;
  dailyMean: { toString(): string } | null;
  risk: string;
  onHand: number | null;
  daysOfSupply: { toString(): string } | null;
  stockoutDate: Date | null;
  reorderPoint: number | null;
  orderUpTo: number | null;
  reorderQty: number;
  expectedCostMinor: bigint | null;
  costCurrency: string;
  forecast: unknown;
  backtest: unknown;
  quality: unknown;
  replenishment: unknown;
  explanation: unknown;
  product: { name: string; sku: string; baseUnit: string };
}) {
  return {
    productId: r.productId,
    name: r.product.name,
    sku: r.product.sku,
    baseUnit: r.product.baseUnit,
    outcome: r.outcome,
    method: r.method,
    methodLabel: METHOD_LABEL[r.method as keyof typeof METHOD_LABEL] ?? r.method,
    confidence: r.confidence,
    dailyMean: r.dailyMean === null ? null : Number(r.dailyMean.toString()),
    risk: r.risk,
    onHand: r.onHand,
    daysOfSupply: r.daysOfSupply === null ? null : Number(r.daysOfSupply.toString()),
    stockoutDate: r.stockoutDate ? ymd(r.stockoutDate) : null,
    reorderPoint: r.reorderPoint,
    orderUpTo: r.orderUpTo,
    reorderQty: r.reorderQty,
    costCurrency: r.costCurrency,
    ...amountOut("expectedCost", r.expectedCostMinor),
    forecast: r.forecast as {
      startDate: string;
      daily: number[] | null;
      dailyLow: number[] | null;
      dailyHigh: number[] | null;
      horizons: Record<"7" | "14" | "30", { total: number; low: number | null; high: number | null }> | null;
    },
    backtest: r.backtest as Record<string, unknown> | null,
    quality: r.quality as { score: number; label: string; /** missing in results from before m2.3.0 */ components?: Record<string, number>; anomalies: { code: string; text: string }[]; series: Record<string, unknown>; /** missing in results from before m2.2.0 */ inferred?: InferredPeriod[] },
    replenishment: r.replenishment as Record<string, unknown> & {
      flags: string[];
      safetyStock: number;
      leadTimeDemand: number | null;
      orderRecommended: boolean;
      orderUpTo: number | null;
    },
    explanation: r.explanation as { reasons: string[]; dataUsed: string[]; computedAt: string },
  };
}

/**
 * Product settings that change a forecast result. A change to any of them queues a refresh (SETTINGS_CHANGE).
 * Creating a product counts as a change too: it may need an owner estimate or a count.
 */
export const FORECAST_SETTING_FIELDS = ["estimatedDailySales", "safetyStock", "leadDays", "moq", "minQty", "maxQty", "reviewDays", "packSize", "active"] as const;

export function forecastSettingsChanged(before: Record<string, unknown> | null, after: Record<string, unknown>): boolean {
  if (before === null) return true;
  return FORECAST_SETTING_FIELDS.some((f) => String(before[f] ?? null) !== String(after[f] ?? null));
}

async function storeToday(tx: Prisma.TransactionClient, storeId: string): Promise<string> {
  const store = await tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { timezone: true } });
  return localToday(store.timezone);
}

/** Starts a manual run. Reuses a run that is still QUEUED for today; a RUNNING one may hold older inputs. */
export async function requestForecastRun(access: StoreAccess, requestId?: string) {
  if (await hitRateLimit(`forecast-run:${access.storeId}`, RUNS_PER_HOUR, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many forecast runs");
  const db = getDb();
  return db.$transaction(async (tx) => {
    // one request at a time per store: two clicks can never create two runs
    await lockForecastQueue(tx, access.storeId);
    const asOf = await storeToday(tx, access.storeId);
    const r = await queueOrReuseRun(tx, { storeId: access.storeId, asOf, trigger: "MANUAL", requestedBy: access.userId, dedupeKey: `forecast:manual:${randomUUID()}` });
    if (!r.reused) await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "forecast.run_requested", resource: "forecast_run", resourceId: r.run.id, requestId });
    return { runId: r.run.id, status: r.run.status, reused: r.reused };
  });
}

/**
 * Called inside the product write's own transaction, so the refresh is queued if and only if the setting change
 * commits. Coalesced: several saves while one run is still QUEUED produce one run.
 */
export async function queueSettingsRefresh(tx: Prisma.TransactionClient, storeId: string, actorId: string, requestId?: string) {
  await lockForecastQueue(tx, storeId);
  const asOf = await storeToday(tx, storeId);
  const r = await queueOrReuseRun(tx, { storeId, asOf, trigger: "SETTINGS_CHANGE", requestedBy: actorId, dedupeKey: `forecast:settings:${randomUUID()}` });
  if (!r.reused) await recordAudit(tx, { storeId, actorId, action: "forecast.run_requested", resource: "forecast_run", resourceId: r.run.id, requestId });
  return r;
}

export async function getRunStatus(access: StoreAccess, runId: string) {
  if (!UUID.test(runId)) throw new AppError("NOT_FOUND", "Run not found");
  const run = await getDb().forecastRun.findFirst({ where: { id: runId, storeId: access.storeId } });
  if (!run) throw new AppError("NOT_FOUND", "Run not found");
  return {
    id: run.id,
    status: run.status,
    trigger: run.trigger,
    asOf: ymd(run.asOf),
    queuedAt: run.queuedAt.toISOString(),
    completedAt: run.completedAt?.toISOString() ?? null,
    errorCode: run.errorCode,
    itemCount: run.itemCount,
  };
}

/**
 * List views (overview, recommendations, risk, dashboard) read the horizon totals, the stock position, the
 * replenishment flags and the first reason. The daily arrays, the interval, the backtest and the quality detail
 * are served by the product endpoint, so they are left out of the list payload (about 4× smaller at 10,000 items).
 */
function toListItem(item: ReturnType<typeof toItem>) {
  return {
    ...item,
    forecast: { startDate: item.forecast.startDate, daily: null, dailyLow: null, dailyHigh: null, horizons: item.forecast.horizons },
    backtest: null,
    quality: { score: item.quality.score, label: item.quality.label, anomalies: [], series: {} as Record<string, unknown> },
    explanation: { reasons: item.explanation.reasons.slice(0, 1), dataUsed: [], computedAt: item.explanation.computedAt },
  };
}

export const RISK_CODES = ["NO_DATA", "STOCKOUT", "DEAD_STOCK", "HIGH", "MEDIUM", "OVERSTOCK", "OK"] as const;
export const OUTCOME_CODES = ["FORECAST", "COLD_START", "NEEDS_INPUT"] as const;
export const CONFIDENCE_CODES = ["HIGH", "MEDIUM", "LOW", "NONE"] as const;
export const SORT_KEYS = ["risk", "name", "daysOfSupply", "reorderQty", "stockoutDate"] as const;

export type ForecastListQuery = {
  page?: number;
  pageSize?: number;
  q?: string;
  risk?: string[];
  excludeRisk?: string[];
  outcome?: string[];
  confidence?: string[];
  orderRecommended?: boolean;
  /** only products with a days-of-supply figure */
  withDays?: boolean;
  sort?: (typeof SORT_KEYS)[number];
  dir?: "asc" | "desc";
};

export type ForecastAggregates = {
  products: number;
  withForecast: number;
  /** STOCKOUT, HIGH or MEDIUM */
  needsAction: number;
  /** NEEDS_INPUT or NO_DATA */
  noData: number;
  dead: number;
  orderRecommended: number;
  /** demand total over each horizon, and how many products have that horizon */
  horizons: Record<"7" | "14" | "30", { products: number; total: number }>;
  byRisk: Record<string, number>;
  byOutcome: Record<string, number>;
  byConfidence: Record<string, number>;
};

/**
 * Store-wide numbers for one run, computed in the database over every product of the run (the list is paged).
 * Only numbers of the run's own results are used: the same rows a list would show.
 */
async function runAggregates(storeId: string, runId: string): Promise<ForecastAggregates> {
  const db = getDb();
  const totals = db.$queryRaw<Record<string, number | string | null>[]>`
    SELECT
      count(*)::int AS products,
      count(*) FILTER (WHERE jsonb_typeof(forecast -> 'horizons') = 'object')::int AS with_forecast,
      count(*) FILTER (WHERE risk::text IN ('STOCKOUT', 'HIGH', 'MEDIUM'))::int AS needs_action,
      count(*) FILTER (WHERE outcome::text = 'NEEDS_INPUT' OR risk::text = 'NO_DATA')::int AS no_data,
      count(*) FILTER (WHERE risk::text = 'DEAD_STOCK')::int AS dead,
      count(*) FILTER (WHERE replenishment ->> 'orderRecommended' = 'true')::int AS order_recommended,
      count(*) FILTER (WHERE jsonb_typeof(forecast #> '{horizons,7}') = 'object')::int AS h7_n,
      COALESCE(SUM((forecast #>> '{horizons,7,total}')::numeric), 0)::float8 AS h7_total,
      count(*) FILTER (WHERE jsonb_typeof(forecast #> '{horizons,14}') = 'object')::int AS h14_n,
      COALESCE(SUM((forecast #>> '{horizons,14,total}')::numeric), 0)::float8 AS h14_total,
      count(*) FILTER (WHERE jsonb_typeof(forecast #> '{horizons,30}') = 'object')::int AS h30_n,
      COALESCE(SUM((forecast #>> '{horizons,30,total}')::numeric), 0)::float8 AS h30_total
    FROM forecast_results WHERE store_id = ${storeId}::uuid AND run_id = ${runId}::uuid`;
  const grouped = db.$queryRaw<{ risk: string | null; outcome: string | null; confidence: string | null; n: number }[]>`
      SELECT risk::text AS risk, outcome::text AS outcome, confidence::text AS confidence, count(*)::int AS n
        FROM forecast_results WHERE store_id = ${storeId}::uuid AND run_id = ${runId}::uuid
       GROUP BY GROUPING SETS ((risk), (outcome), (confidence))`;
  const [[t], rows] = await Promise.all([totals, grouped]);
  // each row counts one value of one of the three columns; the other two are null
  const countsOf = (col: "risk" | "outcome" | "confidence") => Object.fromEntries(rows.flatMap((r) => (r[col] === null ? [] : [[r[col], r.n]])));
  const [byRisk, byOutcome, byConfidence] = [countsOf("risk"), countsOf("outcome"), countsOf("confidence")];
  const n = (k: string) => Number(t?.[k] ?? 0);
  return {
    products: n("products"),
    withForecast: n("with_forecast"),
    needsAction: n("needs_action"),
    noData: n("no_data"),
    dead: n("dead"),
    orderRecommended: n("order_recommended"),
    horizons: {
      "7": { products: n("h7_n"), total: Number(t?.h7_total ?? 0) },
      "14": { products: n("h14_n"), total: Number(t?.h14_total ?? 0) },
      "30": { products: n("h30_n"), total: Number(t?.h30_total ?? 0) },
    },
    byRisk,
    byOutcome,
    byConfidence,
  };
}

/** Overview of the store's latest run: no product list. */
export async function getForecastOverview(access: StoreAccess) {
  const db = getDb();
  const [store, run, active, aggregates] = await Promise.all([
    storeRecord(access.storeId),
    latestForecast(access.storeId),
    activeRun(db, access.storeId),
    latestForecast(access.storeId).then((r) => (r ? runAggregates(access.storeId, r.id) : null)),
  ]);
  return {
    store: { isSynthetic: store.isSynthetic },
    run: run
      ? {
          id: run.id,
          trigger: run.trigger,
          asOf: ymd(run.asOf),
          completedAt: run.completedAt?.toISOString() ?? null,
          algorithmVersion: run.algorithmVersion,
          itemCount: run.itemCount,
          durationMs: run.durationMs,
          dataSummary: run.dataSummary,
        }
      : null,
    activeRun: active ? { id: active.id, status: active.status, queuedAt: active.queuedAt.toISOString() } : null,
    stale: staleAgainst(store, run),
    aggregates,
  };
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * One page of the latest run's results. Filtering, search and sorting run in the database; only the page is read.
 * Ties are broken by days of supply, then product name and id, so paging is stable.
 */
export async function listForecastItems(access: StoreAccess, q: ForecastListQuery = {}) {
  const db = getDb();
  const run = await latestForecast(access.storeId);
  const pageSize = Math.min(Math.max(q.pageSize ?? 50, 1), 100);
  const page = Math.max(q.page ?? 1, 1);
  const empty = { items: [] as ReturnType<typeof toListItem>[], page: { page, pageSize, total: 0, totalPages: 1 } };
  if (!run) return empty;

  const conds: Prisma.Sql[] = [Prisma.sql`fr.store_id = ${access.storeId}::uuid`, Prisma.sql`fr.run_id = ${run.id}::uuid`];
  if (q.q?.trim()) {
    const like = `%${escapeLike(q.q.trim())}%`;
    conds.push(Prisma.sql`(p.name ILIKE ${like} OR p.sku ILIKE ${like})`);
  }
  if (q.risk?.length) conds.push(Prisma.sql`fr.risk::text IN (${Prisma.join(q.risk)})`);
  if (q.excludeRisk?.length) conds.push(Prisma.sql`fr.risk::text NOT IN (${Prisma.join(q.excludeRisk)})`);
  if (q.outcome?.length) conds.push(Prisma.sql`fr.outcome::text IN (${Prisma.join(q.outcome)})`);
  if (q.confidence?.length) conds.push(Prisma.sql`fr.confidence::text IN (${Prisma.join(q.confidence)})`);
  if (q.orderRecommended !== undefined) conds.push(Prisma.sql`(fr.replenishment ->> 'orderRecommended') = ${String(q.orderRecommended)}`);
  if (q.withDays) conds.push(Prisma.sql`fr.days_of_supply IS NOT NULL`);
  const where = Prisma.join(conds, " AND ");

  const sort = q.sort ?? "risk";
  const dir = q.dir === "desc" ? Prisma.raw("DESC") : Prisma.raw("ASC");
  // risk order follows RISK_PRIORITY (STOCKOUT first), not the enum's declaration order
  const key: Record<(typeof SORT_KEYS)[number], Prisma.Sql> = {
    risk: Prisma.sql`CASE fr.risk::text WHEN 'STOCKOUT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'DEAD_STOCK' THEN 3 WHEN 'OVERSTOCK' THEN 4 WHEN 'NO_DATA' THEN 5 ELSE 6 END`,
    name: Prisma.sql`p.name`,
    daysOfSupply: Prisma.sql`fr.days_of_supply`,
    reorderQty: Prisma.sql`fr.reorder_qty`,
    stockoutDate: Prisma.sql`fr.stockout_date`,
  };

  const [count, ids] = await Promise.all([
    db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM forecast_results fr JOIN products p ON p.id = fr.product_id AND p.store_id = fr.store_id
       WHERE ${where}`,
    db.$queryRaw<{ id: string }[]>`
      SELECT fr.id FROM forecast_results fr JOIN products p ON p.id = fr.product_id AND p.store_id = fr.store_id
       WHERE ${where}
       ORDER BY ${key[sort]} ${dir} NULLS LAST, fr.days_of_supply ASC NULLS LAST, p.name ASC, fr.product_id ASC
       LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
  ]);
  const total = count[0]?.n ?? 0;
  const rows = ids.length
    ? await db.forecastResult.findMany({
        where: { id: { in: ids.map((r) => r.id) } },
        include: { product: { select: { name: true, sku: true, baseUnit: true } } },
      })
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  return {
    items: ids.flatMap((x) => {
      const r = byId.get(x.id);
      return r ? [toListItem(toItem(r))] : [];
    }),
    page: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  };
}

/** Overview plus one page of items, for API clients. */
export async function getStoreForecast(access: StoreAccess, q: ForecastListQuery = {}) {
  const [overview, list] = await Promise.all([getForecastOverview(access), listForecastItems(access, q)]);
  return { ...overview, ...list };
}

export async function getProductForecast(access: StoreAccess, productId: string) {
  if (!UUID.test(productId)) throw new AppError("NOT_FOUND", "Product not found");
  const db = getDb();
  const product = await db.product.findFirst({
    where: { id: productId, storeId: access.storeId },
    select: {
      id: true, name: true, sku: true, baseUnit: true, packSize: true, safetyStock: true, leadDays: true,
      reviewDays: true, moq: true, minQty: true, maxQty: true, estimatedDailySales: true, version: true,
      balance: { select: { onHand: true, lastCountedAt: true } },
    },
  });
  if (!product) throw new AppError("NOT_FOUND", "Product not found");
  const [run, store] = await Promise.all([latestForecast(access.storeId), storeRecord(access.storeId)]);
  const stale = staleAgainst(store, run);
  const asOf = run ? ymd(run.asOf) : localToday(store.timezone);
  const result = run ? await db.forecastResult.findFirst({ where: { storeId: access.storeId, runId: run.id, productId }, include: { product: { select: { name: true, sku: true, baseUnit: true } } } }) : null;

  // history for the chart: the same rules as the engine (missing ≠ zero, stockout censored), last 120 days
  const from = new Date(Date.parse(`${asOf}T00:00:00Z`) - 120 * 86_400_000);
  const sales = await db.dailySale.findMany({
    where: { storeId: access.storeId, productId, date: { gte: from, lte: new Date(`${asOf}T00:00:00Z`) } },
    select: { date: true, qty: true, source: true, stockoutFlag: true, snapshotVersion: true, provenance: true },
  });
  const rows: SalesRow[] = sales.map((s) => ({ date: ymd(s.date), qty: s.qty, source: s.source as SourceName, stockoutFlag: s.stockoutFlag, version: s.snapshotVersion, provenance: s.provenance }));
  const fromYmd = ymd(from);
  const { days, quality } = buildSeries(rows, fromYmd, new Date(Date.parse(`${asOf}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10));

  return {
    product: {
      id: product.id,
      name: product.name,
      sku: product.sku,
      baseUnit: product.baseUnit,
      packSize: product.packSize,
      safetyStock: product.safetyStock,
      leadDays: product.leadDays,
      reviewDays: product.reviewDays,
      minQty: product.minQty,
      maxQty: product.maxQty,
      moq: product.moq,
      estimatedDailySales: product.estimatedDailySales?.toString() ?? null,
      version: product.version,
      onHand: product.balance?.onHand ?? null,
      lastCountedAt: product.balance?.lastCountedAt ? ymd(product.balance.lastCountedAt) : null,
    },
    run: run ? { id: run.id, asOf: ymd(run.asOf), completedAt: run.completedAt?.toISOString() ?? null } : null,
    stale,
    result: result ? toItem(result) : null,
    history: days.map((d) => ({ date: d.date, status: d.status, qty: d.qty })),
    historyQuality: { coverage: quality.coverage, recordedDays: quality.recordedDays, missingDays: quality.missingDays, stockoutDays: quality.stockoutDays },
  };
}
