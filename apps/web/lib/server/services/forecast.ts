import { randomUUID } from "node:crypto";
import { activeRun, isStale, latestDoneRun, queueOrReuseRun } from "@stockai/forecast/db";
import type { Prisma } from "@stockai/db";
import { buildSeries, localToday, METHOD_LABEL, type SalesRow, type SourceName } from "@stockai/forecast";
import { AppError } from "@stockai/shared";
import { getDb } from "../db";
import { hitRateLimit } from "../rate-limit";
import type { StoreAccess } from "../permissions/access";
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
  expectedCostVnd: bigint | null;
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
    expectedCostVnd: r.expectedCostVnd === null ? null : r.expectedCostVnd.toString(),
    forecast: r.forecast as {
      startDate: string;
      daily: number[] | null;
      dailyLow: number[] | null;
      dailyHigh: number[] | null;
      horizons: Record<"7" | "14" | "30", { total: number; low: number | null; high: number | null }> | null;
    },
    backtest: r.backtest as Record<string, unknown> | null,
    quality: r.quality as { score: number; label: string; anomalies: { code: string; text: string }[]; series: Record<string, unknown> },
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
export const FORECAST_SETTING_FIELDS = ["estimatedDailySales", "safetyStock", "leadDays", "moq", "reviewDays", "packSize", "active"] as const;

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
  if (hitRateLimit(`forecast-run:${access.storeId}`, RUNS_PER_HOUR, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many forecast runs");
  const db = getDb();
  return db.$transaction(async (tx) => {
    // one request at a time per store: two clicks can never create two runs
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${access.storeId}))`;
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
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${storeId}))`;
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

export async function getStoreForecast(access: StoreAccess) {
  const db = getDb();
  const [store, run, active, stale] = await Promise.all([
    db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { isSynthetic: true } }),
    latestDoneRun(db, access.storeId),
    activeRun(db, access.storeId),
    isStale(db, access.storeId),
  ]);
  const rows = run
    ? await db.forecastResult.findMany({
        where: { storeId: access.storeId, runId: run.id },
        include: { product: { select: { name: true, sku: true, baseUnit: true } } },
        orderBy: { product: { name: "asc" } },
      })
    : [];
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
    stale,
    items: rows.map((r) => toListItem(toItem(r))),
  };
}

export async function getProductForecast(access: StoreAccess, productId: string) {
  if (!UUID.test(productId)) throw new AppError("NOT_FOUND", "Product not found");
  const db = getDb();
  const product = await db.product.findFirst({
    where: { id: productId, storeId: access.storeId },
    select: {
      id: true, name: true, sku: true, baseUnit: true, packSize: true, safetyStock: true, leadDays: true,
      reviewDays: true, moq: true, estimatedDailySales: true, version: true,
      balance: { select: { onHand: true, lastCountedAt: true } },
    },
  });
  if (!product) throw new AppError("NOT_FOUND", "Product not found");
  const [run, stale] = await Promise.all([latestDoneRun(db, access.storeId), isStale(db, access.storeId)]);
  const asOf = run ? ymd(run.asOf) : localToday((await db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true } })).timezone);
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
