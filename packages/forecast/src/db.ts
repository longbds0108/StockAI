import { createHash } from "node:crypto";
import { Prisma, type Db } from "@stockai/db";
import { analyzeProduct, ALGORITHM_VERSION, PARAMS, type ProductInput, type ProductResult } from "./analyze";
import { addDays, type YMD } from "./dates";
import type { SalesRow, SourceName } from "./series";

/**
 * Database side of a forecast run: load inputs (store-scoped), compute with the pure engine, and write
 * results in ONE transaction with the run becoming DONE and its audit event. A crash before that commit
 * leaves no partial results; the job is retried with the same run id.
 */
export const FORECAST_JOB = "FORECAST_RUN";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export type RunSummary = {
  products: number;
  forecast: number;
  coldStart: number;
  needsInput: number;
  salesRows: number;
  ledgerBatchesChecked: number;
  ledgerBatchesMismatched: number;
  windowFrom: YMD;
  windowTo: YMD;
};

/** Store-scoped load. Every query filters by storeId; nothing from another store can enter the run. */
export async function loadInputs(db: Db, storeId: string, asOf: YMD): Promise<{ inputs: ProductInput[]; summary: RunSummary; inputsAt: Date }> {
  // Taken before the first read: every row committed before this instant is visible to the reads below.
  // Anything committed later may or may not be included, so the run counts as stale for it (conservative).
  const inputsAt = new Date();
  const from = addDays(asOf, -PARAMS.lookbackDays);
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${asOf}T00:00:00Z`);
  const products = await db.product.findMany({
    where: { storeId, active: true },
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, sku: true, baseUnit: true, packSize: true, estimatedDailySales: true,
      safetyStock: true, leadDays: true, reviewDays: true, moq: true,
      balance: { select: { onHand: true, lastCountedAt: true } },
    },
  });
  const sales = await db.dailySale.findMany({
    where: { storeId, date: { gte: start, lte: end } },
    select: { productId: true, date: true, qty: true, source: true, stockoutFlag: true, snapshotVersion: true, provenance: true },
  });

  // Ledger cross-check only. SALE movements are never a demand source: they are the stock side of the same
  // manual entries, so counting both would double the sales.
  const ledgerRows = await db.inventoryMovement.groupBy({
    by: ["productId", "sourceId"],
    where: { storeId, type: "SALE", sourceType: "MANUAL", happenedAt: { gte: start } },
    _sum: { delta: true },
  });
  const manualByBatch = new Map<string, number>();
  for (const s of sales) {
    if (s.source !== "MANUAL" || !s.provenance.startsWith("manual:")) continue;
    const k = `${s.productId}|${s.provenance.slice("manual:".length)}`;
    manualByBatch.set(k, (manualByBatch.get(k) ?? 0) + s.qty);
  }
  const ledger = new Map<string, { checked: number; mismatched: number }>();
  for (const r of ledgerRows) {
    const k = `${r.productId}|${r.sourceId}`;
    const soldInLedger = -(r._sum.delta ?? 0);
    const entry = ledger.get(r.productId) ?? { checked: 0, mismatched: 0 };
    entry.checked += 1;
    if ((manualByBatch.get(k) ?? 0) !== soldInLedger) entry.mismatched += 1;
    ledger.set(r.productId, entry);
  }

  // last confirmed invoice price per base unit (invoice unit price ÷ units per invoice unit)
  const drafts = await db.extractionDraft.findMany({
    where: { storeId, status: "CONFIRMED" },
    orderBy: { reviewedAt: "desc" },
    take: 500,
    select: { validatedJson: true },
  });
  const unitCost = new Map<string, bigint>();
  for (const d of drafts) {
    const v = d.validatedJson as { lines?: { productId: string | null; include: boolean; unitCostMinor: string | null; unitsPerUnit: number }[] } | null;
    for (const l of v?.lines ?? []) {
      if (!l.include || !l.productId || l.unitCostMinor === null || unitCost.has(l.productId) || l.unitsPerUnit < 1) continue;
      unitCost.set(l.productId, BigInt(Math.round(Number(l.unitCostMinor) / l.unitsPerUnit)));
    }
  }

  const rowsBy = new Map<string, SalesRow[]>();
  for (const s of sales) {
    const list = rowsBy.get(s.productId) ?? [];
    list.push({ date: ymd(s.date), qty: s.qty, source: s.source as SourceName, stockoutFlag: s.stockoutFlag, version: s.snapshotVersion, provenance: s.provenance });
    rowsBy.set(s.productId, list);
  }

  const inputs: ProductInput[] = products.map((p) => ({
    productId: p.id,
    name: p.name,
    sku: p.sku,
    baseUnit: p.baseUnit,
    packSize: p.packSize,
    estimatedDailySales: p.estimatedDailySales === null ? null : Number(p.estimatedDailySales),
    safetyStock: p.safetyStock,
    leadDays: p.leadDays,
    reviewDays: p.reviewDays,
    moq: p.moq,
    onHand: p.balance?.onHand ?? null,
    lastCountedAt: p.balance?.lastCountedAt ? ymd(p.balance.lastCountedAt) : null,
    unitCostVnd: unitCost.get(p.id) ?? null,
    rows: rowsBy.get(p.id) ?? [],
    asOf,
    ledger: ledger.get(p.id) ?? { checked: 0, mismatched: 0 },
  }));

  const summary: RunSummary = {
    products: inputs.length,
    forecast: 0,
    coldStart: 0,
    needsInput: 0,
    salesRows: sales.length,
    ledgerBatchesChecked: ledgerRows.length,
    ledgerBatchesMismatched: inputs.reduce((a, i) => a + i.ledger.mismatched, 0),
    windowFrom: from,
    windowTo: asOf,
  };
  return { inputs, summary, inputsAt };
}

export function computeRun(inputs: ProductInput[], summary: RunSummary): { results: ProductResult[]; summary: RunSummary } {
  const results = inputs.map(analyzeProduct);
  summary.forecast = results.filter((r) => r.outcome === "FORECAST").length;
  summary.coldStart = results.filter((r) => r.outcome === "COLD_START").length;
  summary.needsInput = results.filter((r) => r.outcome === "NEEDS_INPUT").length;
  return { results, summary };
}

/** Moves a QUEUED (or stale RUNNING) run to RUNNING. Returns false when the run is already final. */
export async function markRunStarted(db: Db, runId: string, storeId: string): Promise<boolean> {
  const { count } = await db.forecastRun.updateMany({
    where: { id: runId, storeId, status: { in: ["QUEUED", "RUNNING"] } },
    data: { status: "RUNNING", startedAt: new Date() },
  });
  return count === 1;
}

/**
 * Invariant checked before anything is written. Postgres numeric accepts NaN and Infinity, so the database
 * would not stop a broken value; this check does.
 */
export function assertResultsValid(results: ProductResult[]) {
  const bad = (v: number | null | undefined, allowNegative = false) => v !== null && v !== undefined && (!Number.isFinite(v) || (!allowNegative && v < 0));
  for (const r of results) {
    const numbers = [r.dailyMean, r.daysOfSupply, r.reorderQty, r.reorderPoint, r.orderUpTo, r.onHand];
    if (numbers.some((v) => bad(v))) throw new Error(`invalid forecast value for product ${r.productId}`);
    const f = r.forecast.daily ?? [];
    if (f.some((v) => bad(v))) throw new Error(`invalid daily forecast for product ${r.productId}`);
  }
}

/** The run is no longer RUNNING (finished by another worker, or failed). Its results must not be written. */
export class RunNotRunningError extends Error {
  constructor(runId: string) {
    super(`forecast run ${runId} is not running`);
  }
}

/**
 * Writing a large run takes seconds (10,000 products: tens of seconds). Prisma's default interactive transaction
 * timeout is 5 s, which closed the transaction mid-write; this allows up to 5 minutes for the write itself.
 */
export const FINISH_TX_TIMEOUT_MS = 300_000;

export async function finishRun(db: Db, args: { runId: string; storeId: string; results: ProductResult[]; summary: RunSummary; startedMs: number; inputsAt: Date }) {
  const { runId, storeId, results, summary, startedMs, inputsAt } = args;
  assertResultsValid(results);
  await db.$transaction(async (tx) => {
    // status first: this locks the run row and refuses a run that is no longer RUNNING before any row is written
    const moved = await tx.forecastRun.updateMany({
      where: { id: runId, storeId, status: "RUNNING" },
      data: { status: "DONE", completedAt: new Date(), durationMs: Date.now() - startedMs, itemCount: results.length, dataSummary: summary as unknown as Prisma.InputJsonValue, inputsAt },
    });
    if (moved.count !== 1) throw new RunNotRunningError(runId);
    // written in batches: one statement per 1,000 rows keeps each INSERT small (10,000 products would be one huge statement)
    const rows = results.map((r) => ({
          storeId,
          runId,
          productId: r.productId,
          outcome: r.outcome,
          method: r.method,
          confidence: r.confidence,
          dailyMean: r.dailyMean === null ? null : new Prisma.Decimal(r.dailyMean),
          risk: r.risk,
          onHand: r.onHand,
          daysOfSupply: r.daysOfSupply === null ? null : new Prisma.Decimal(r.daysOfSupply),
          stockoutDate: r.stockoutDate ? new Date(`${r.stockoutDate}T00:00:00Z`) : null,
          reorderPoint: r.reorderPoint,
          orderUpTo: r.orderUpTo,
          reorderQty: r.reorderQty,
          expectedCostVnd: r.expectedCostVnd,
          forecast: r.forecast as unknown as Prisma.InputJsonValue,
          backtest: r.backtest === null ? Prisma.JsonNull : (r.backtest as unknown as Prisma.InputJsonValue),
          quality: r.quality as unknown as Prisma.InputJsonValue,
          replenishment: { ...r.replenishment, expectedCostVnd: r.replenishment.expectedCostVnd?.toString() ?? null } as unknown as Prisma.InputJsonValue,
          explanation: r.explanation as unknown as Prisma.InputJsonValue,
    }));
    for (let i = 0; i < rows.length; i += 1000) await tx.forecastResult.createMany({ data: rows.slice(i, i + 1000) });
    await tx.auditEvent.create({
      data: { storeId, actorType: "SYSTEM", action: "forecast.run_completed", resource: "forecast_run", resourceId: runId, afterHash: sha(JSON.stringify(summary)) },
    });
  }, { timeout: FINISH_TX_TIMEOUT_MS, maxWait: 10_000 });
}

export async function markRunFailed(db: Db, runId: string, storeId: string, code: string) {
  await db.$transaction(async (tx) => {
    const moved = await tx.forecastRun.updateMany({
      where: { id: runId, storeId, status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "FAILED", errorCode: code, completedAt: new Date() },
    });
    if (moved.count === 1) {
      await tx.auditEvent.create({ data: { storeId, actorType: "SYSTEM", action: "forecast.run_failed", resource: "forecast_run", resourceId: runId, afterHash: sha(code) } });
    }
  });
}

/**
 * Creates a QUEUED run and its outbox job in one transaction. dedupeKey makes the job itself idempotent; the
 * caller decides whether a new run is wanted at all (see activeRun).
 */
export async function enqueueRun(
  tx: Prisma.TransactionClient,
  args: { storeId: string; asOf: YMD; trigger: "MANUAL" | "SCHEDULED" | "DATA_CHANGE" | "SETTINGS_CHANGE"; requestedBy: string | null; dedupeKey: string },
) {
  const run = await tx.forecastRun.create({
    data: {
      storeId: args.storeId,
      status: "QUEUED",
      trigger: args.trigger,
      requestedBy: args.requestedBy,
      algorithmVersion: ALGORITHM_VERSION,
      asOf: new Date(`${args.asOf}T00:00:00Z`),
      params: PARAMS as unknown as Prisma.InputJsonValue,
    },
  });
  await tx.outboxJob.create({
    data: { storeId: args.storeId, type: FORECAST_JOB, aggregateId: run.id, dedupeKey: args.dedupeKey, payload: {} },
  });
  return run;
}

/**
 * Coalescing: a QUEUED run for the same store and day has not read its inputs yet, so it will see any change
 * made before it starts. Reuse it instead of queueing another. A RUNNING run may already have read old data,
 * so it is not reused. Callers hold the store's advisory lock (see services/forecast.ts).
 */
export async function queueOrReuseRun(
  tx: Prisma.TransactionClient,
  args: { storeId: string; asOf: YMD; trigger: "MANUAL" | "SETTINGS_CHANGE"; requestedBy: string | null; dedupeKey: string },
): Promise<{ run: { id: string; status: string }; reused: boolean }> {
  const queued = await tx.forecastRun.findFirst({
    where: { storeId: args.storeId, status: "QUEUED", asOf: new Date(`${args.asOf}T00:00:00Z`) },
    orderBy: { queuedAt: "desc" },
    select: { id: true, status: true },
  });
  if (queued) return { run: queued, reused: true };
  const run = await enqueueRun(tx, args);
  return { run: { id: run.id, status: run.status }, reused: false };
}

export async function activeRun(db: Db, storeId: string) {
  return db.forecastRun.findFirst({ where: { storeId, status: { in: ["QUEUED", "RUNNING"] } }, orderBy: { queuedAt: "desc" } });
}

/**
 * The newest finished run is the one that read the newest inputs, not the one that finished last: a slow run
 * that started with older data must not replace a newer result.
 */
export async function latestDoneRun(db: Db, storeId: string) {
  return db.forecastRun.findFirst({
    where: { storeId, status: "DONE" },
    orderBy: [{ inputsAt: { sort: "desc", nulls: "last" } }, { completedAt: "desc" }],
  });
}

/** True when sales, counts or stock moved after the latest finished run (or no run exists yet). */
export async function isStale(db: Db, storeId: string): Promise<boolean> {
  const last = await latestDoneRun(db, storeId);
  const since = last?.inputsAt ?? last?.completedAt;
  if (!since) return true;
  // settings changes are handled at the moment they happen (SETTINGS_CHANGE), not as stale data
  // The newest row per source is read with a backward index scan on (store_id, created_at): constant time per
  // store. A range predicate (created_at > since) planned as a sequential scan (about 1 s at 3.6 million sales rows).
  // The comparison runs in SQL, not in JS: Prisma returns Date values at millisecond precision, and a change
  // committed a fraction of a millisecond after inputs_at would compare equal and be missed.
  const rows = await db.$queryRaw<{ stale: boolean }[]>`
    SELECT (
      EXISTS (SELECT 1 FROM (SELECT created_at FROM daily_sales WHERE store_id = ${storeId}::uuid ORDER BY created_at DESC LIMIT 1) s WHERE s.created_at > ${since})
      OR EXISTS (SELECT 1 FROM (SELECT created_at FROM inventory_counts WHERE store_id = ${storeId}::uuid ORDER BY created_at DESC LIMIT 1) c WHERE c.created_at > ${since})
      OR EXISTS (SELECT 1 FROM (SELECT happened_at FROM inventory_movements WHERE store_id = ${storeId}::uuid ORDER BY happened_at DESC LIMIT 1) m WHERE m.happened_at > ${since})
    ) AS stale`;
  return rows[0]?.stale === true;
}
