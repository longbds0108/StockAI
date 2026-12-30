import { createHash } from "node:crypto";
import { Prisma, type Db } from "@stockai/db";
import { divRound, LEGACY_CURRENCY } from "@stockai/shared";
import { analyzeProduct, ALGORITHM_VERSION, PARAMS, type ProductInput, type ProductResult } from "./analyze";
import { addDays, localToday, type YMD } from "./dates";
import { INFER, type GoodsMovement, type StockAnchor, type StockHistory } from "./infer";
import type { SalesRow, SourceName } from "./series";

/**
 * Database side of a forecast run.
 *
 * Consistency (M2.1, A1). Every write that changes a forecast input increments `stores.data_revision` in the same
 * transaction (database triggers, migration 20261224230000). A run:
 *  1. reads its inputs in ONE repeatable-read transaction and records the revision of that snapshot;
 *  2. publishes only while the store is still at that revision. The check locks the store row, so a writer
 *     cannot change the inputs between the check and the commit;
 *  3. if the revision moved, ends as SUPERSEDED with no result rows and queues a new run.
 * Timestamps are not used to decide what a run saw.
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

export type ComputedRun = { results: ProductResult[]; summary: RunSummary; inputRevision: number; inputsAt: Date };

/** purchase order statuses whose open quantity counts as incoming stock (M3, spec 5.4 / B5) */
export const INBOUND_STATUSES = ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "NEEDS_REVIEW"] as const;

/**
 * products read per batch: bounds the sales rows held in memory at any time (M2.1, A2).
 * Measured on 10,000 products / 3.65 M sales rows (same machine): 250 → 34 s fetch, 355 MB RSS;
 * 1000 → 18 s, 718 MB; 2500 → 14 s, 912 MB; one query for all → 20 s and out of heap (2 GB).
 */
export const PRODUCT_BATCH = 1000;
/** the snapshot transaction covers the whole computation (seconds for 10,000 products) */
export const COMPUTE_TX_TIMEOUT_MS = 600_000;

/**
 * Reads every input of a store and computes the results, inside one REPEATABLE READ transaction: all reads see
 * the same snapshot, and the revision recorded with the result is the revision of that snapshot. Sales are read in
 * batches of products, so only one batch of sales rows is in memory at a time.
 */
export async function computeStoreRun(db: Db, storeId: string, asOf: YMD): Promise<ComputedRun> {
  return db.$transaction(
    async (tx) => {
      const inputsAt = new Date();
      const store = await tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { dataRevision: true, timezone: true, staleCountHours: true } });
      const from = addDays(asOf, -PARAMS.lookbackDays);
      const start = new Date(`${from}T00:00:00Z`);
      const end = new Date(`${asOf}T00:00:00Z`);

      const products = await tx.product.findMany({
        where: { storeId, active: true },
        orderBy: { name: "asc" },
        select: {
          id: true, name: true, sku: true, baseUnit: true, packSize: true, estimatedDailySales: true,
          safetyStock: true, leadDays: true, reviewDays: true, moq: true, minQty: true, maxQty: true,
          balance: { select: { onHand: true, lastCountedAt: true } },
        },
      });

      // Ledger cross-check only. SALE movements are never a demand source: they are the stock side of the same
      // manual entries, so counting both would double the sales.
      const ledgerRows = await tx.inventoryMovement.groupBy({
        by: ["productId", "sourceId"],
        where: { storeId, type: "SALE", sourceType: "MANUAL", happenedAt: { gte: start } },
        _sum: { delta: true },
      });
      const ledgerByProduct = new Map<string, { sourceId: string | null; sold: number }[]>();
      for (const r of ledgerRows) {
        const list = ledgerByProduct.get(r.productId) ?? [];
        list.push({ sourceId: r.sourceId, sold: -(r._sum.delta ?? 0) });
        ledgerByProduct.set(r.productId, list);
      }

      // last confirmed invoice price per base unit (invoice unit price ÷ units per invoice unit)
      const drafts = await tx.extractionDraft.findMany({
        where: { storeId, status: "CONFIRMED" },
        orderBy: { reviewedAt: "desc" },
        take: 500,
        select: { validatedJson: true },
      });
      const unitCost = new Map<string, { minor: bigint; currency: string }>();
      for (const d of drafts) {
        const v = d.validatedJson as { currency?: string; lines?: { productId: string | null; include: boolean; unitCostMinor: string | null; unitsPerUnit: number }[] } | null;
        for (const l of v?.lines ?? []) {
          if (!l.include || !l.productId || l.unitCostMinor === null || unitCost.has(l.productId) || l.unitsPerUnit < 1) continue;
          unitCost.set(l.productId, { minor: divRound(BigInt(l.unitCostMinor), BigInt(l.unitsPerUnit)), currency: v?.currency ?? LEGACY_CURRENCY });
        }
      }

      // inbound stock with a reliable status only (M3): supplier-confirmed, awaiting delivery, or partly received
      const inbound = await tx.purchaseOrderLine.groupBy({
        by: ["productId"],
        where: { storeId, order: { status: { in: [...INBOUND_STATUSES] } } },
        _sum: { qtyOrdered: true, qtyReceived: true, qtyShort: true },
      });
      const onOrderByProduct = new Map(
        inbound.map((r) => [r.productId, Math.max(0, (r._sum.qtyOrdered ?? 0) - (r._sum.qtyReceived ?? 0) - (r._sum.qtyShort ?? 0))]),
      );
      const results: ProductResult[] = [];
      let salesRows = 0;
      let ledgerMismatched = 0;
      for (let i = 0; i < products.length; i += PRODUCT_BATCH) {
        const batch = products.slice(i, i + PRODUCT_BATCH);
        const sales = await tx.dailySale.findMany({
          where: { storeId, productId: { in: batch.map((p) => p.id) }, date: { gte: start, lte: end } },
          select: { productId: true, date: true, qty: true, source: true, stockoutFlag: true, snapshotVersion: true, provenance: true },
        });
        salesRows += sales.length;
        const rowsBy = new Map<string, SalesRow[]>();
        const manualByBatch = new Map<string, number>();
        for (const s of sales) {
          const list = rowsBy.get(s.productId) ?? [];
          list.push({ date: ymd(s.date), qty: s.qty, source: s.source as SourceName, stockoutFlag: s.stockoutFlag, version: s.snapshotVersion, provenance: s.provenance });
          rowsBy.set(s.productId, list);
          if (s.source === "MANUAL" && s.provenance.startsWith("manual:")) {
            const k = `${s.productId}|${s.provenance.slice("manual:".length)}`;
            manualByBatch.set(k, (manualByBatch.get(k) ?? 0) + s.qty);
          }
        }
        const history = await stockHistory(tx, storeId, batch.map((p) => p.id), addDays(asOf, -INFER.lookbackDays), store.timezone);
        for (const p of batch) {
          const ledger = { checked: 0, mismatched: 0 };
          for (const l of ledgerByProduct.get(p.id) ?? []) {
            ledger.checked += 1;
            if ((manualByBatch.get(`${p.id}|${l.sourceId}`) ?? 0) !== l.sold) ledger.mismatched += 1;
          }
          ledgerMismatched += ledger.mismatched;
          const input: ProductInput = {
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
            minQty: p.minQty,
            maxQty: p.maxQty,
            staleCountHours: store.staleCountHours,
            onHand: p.balance?.onHand ?? null,
            lastCountedAt: p.balance?.lastCountedAt ? ymd(p.balance.lastCountedAt) : null,
            unitCostMinor: unitCost.get(p.id)?.minor ?? null,
            costCurrency: unitCost.get(p.id)?.currency ?? LEGACY_CURRENCY,
            onOrder: onOrderByProduct.get(p.id) ?? 0,
            rows: rowsBy.get(p.id) ?? [],
            asOf,
            stockHistory: history.get(p.id),
            ledger,
          };
          results.push(analyzeProduct(input));
        }
      }

      const summary: RunSummary = {
        products: products.length,
        forecast: results.filter((r) => r.outcome === "FORECAST").length,
        coldStart: results.filter((r) => r.outcome === "COLD_START").length,
        needsInput: results.filter((r) => r.outcome === "NEEDS_INPUT").length,
        salesRows,
        ledgerBatchesChecked: ledgerRows.length,
        ledgerBatchesMismatched: ledgerMismatched,
        windowFrom: from,
        windowTo: asOf,
      };
      return { results, summary, inputRevision: store.dataRevision, inputsAt };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: COMPUTE_TX_TIMEOUT_MS, maxWait: 10_000 },
  );
}

/**
 * Stock counts, opening stock and goods movements of a batch of products, for the sales nobody recorded (infer.ts).
 * A count that was reversed no longer stands. A movement that was corrected, and the correction itself, are left out:
 * the goods never moved. Products with fewer than two counts have nothing to compare and are not returned.
 */
export async function stockHistory(tx: Prisma.TransactionClient, storeId: string, productIds: string[], since: YMD, timezone: string): Promise<Map<string, StockHistory>> {
  const out = new Map<string, StockHistory>();
  if (productIds.length === 0) return out;
  const start = new Date(`${since}T00:00:00Z`);
  const anchors = await tx.$queryRaw<{ product_id: string; id: string; qty: number; recorded_at: Date; at: Date }[]>`
    SELECT * FROM (
      SELECT a.*, count(*) OVER (PARTITION BY a.product_id) AS n FROM (
        SELECT c.product_id, c.id, c.counted_qty AS qty, c.created_at AS recorded_at, c.counted_at AS at
          FROM inventory_counts c
         WHERE c.store_id = ${storeId}::uuid AND c.product_id = ANY(${productIds}::uuid[]) AND c.created_at >= ${start}
           AND NOT EXISTS (SELECT 1 FROM inventory_movements r WHERE r.corrects_id = c.movement_id)
        UNION ALL
        SELECT m.product_id, m.id, m.delta, m.created_at, m.happened_at
          FROM inventory_movements m
         WHERE m.store_id = ${storeId}::uuid AND m.product_id = ANY(${productIds}::uuid[]) AND m.type = 'OPENING' AND m.source_type <> 'COUNT' AND m.created_at >= ${start}
           AND NOT EXISTS (SELECT 1 FROM inventory_movements r WHERE r.corrects_id = m.id)
      ) a
    ) x WHERE x.n > 1`;
  if (anchors.length === 0) return out;
  for (const a of anchors) {
    const h = out.get(a.product_id) ?? { timezone, anchors: [] as StockAnchor[], goods: [] as GoodsMovement[] };
    h.anchors.push({ id: a.id, qty: a.qty, recordedAt: a.recorded_at, at: a.at });
    out.set(a.product_id, h);
  }
  const goods = await tx.$queryRaw<{ product_id: string; type: GoodsMovement["type"]; delta: number; recorded_at: Date; at: Date }[]>`
    SELECT m.product_id, m.type::text AS type, m.delta, m.created_at AS recorded_at, m.happened_at AS at
      FROM inventory_movements m
     WHERE m.store_id = ${storeId}::uuid AND m.product_id = ANY(${[...out.keys()]}::uuid[])
       AND m.type IN ('RECEIPT', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'SHRINKAGE') AND m.created_at >= ${start}
       AND NOT EXISTS (SELECT 1 FROM inventory_movements r WHERE r.corrects_id = m.id)`;
  for (const m of goods) out.get(m.product_id)!.goods.push({ type: m.type, delta: m.delta, recordedAt: m.recorded_at, at: m.at });
  return out;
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

export type PublishOutcome = "published" | "superseded";

/**
 * Publishes a computed run, or ends it as SUPERSEDED when the store changed after its snapshot.
 *
 * The first statement locks the store row (FOR NO KEY UPDATE, the same lock a revision bump takes) and reads its
 * current revision. Writers that change inputs wait behind this transaction, so the check and the publication are
 * atomic. A RUNNING run whose revision still matches is published with its rows; any other outcome writes no result.
 */
export async function finishRun(
  db: Db,
  args: { runId: string; storeId: string; results: ProductResult[]; summary: RunSummary; startedMs: number; inputRevision: number; inputsAt: Date },
): Promise<PublishOutcome> {
  const { runId, storeId, results, summary, startedMs, inputRevision, inputsAt } = args;
  assertResultsValid(results);
  return db.$transaction(
    async (tx) => {
      const [current] = await tx.$queryRaw<{ data_revision: number }[]>`
        SELECT data_revision FROM stores WHERE id = ${storeId}::uuid FOR NO KEY UPDATE`;
      if (!current) throw new RunNotRunningError(runId);

      if (current.data_revision !== inputRevision) {
        const moved = await tx.forecastRun.updateMany({
          where: { id: runId, storeId, status: "RUNNING" },
          data: { status: "SUPERSEDED", errorCode: "INPUTS_CHANGED", completedAt: new Date(), durationMs: Date.now() - startedMs, inputRevision, inputsAt },
        });
        if (moved.count !== 1) throw new RunNotRunningError(runId);
        // a new run for the current inputs (coalesced with any run already queued)
        const store = await tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { timezone: true } });
        await lockForecastQueue(tx, storeId);
        await queueOrReuseRun(tx, {
          storeId,
          asOf: localToday(store.timezone),
          trigger: "DATA_CHANGE",
          requestedBy: null,
          dedupeKey: `forecast:revision:${storeId}:${current.data_revision}`,
        });
        // createMany: no RETURNING, so the worker role can add to the audit log without being able to read it
        await tx.auditEvent.createMany({
          data: { storeId, actorType: "SYSTEM", action: "forecast.run_superseded", resource: "forecast_run", resourceId: runId, afterHash: sha(`${inputRevision}->${current.data_revision}`) },
        });
        return "superseded";
      }

      // status first: this refuses a run that is no longer RUNNING before any row is written
      const moved = await tx.forecastRun.updateMany({
        where: { id: runId, storeId, status: "RUNNING" },
        data: { status: "DONE", completedAt: new Date(), durationMs: Date.now() - startedMs, itemCount: results.length, dataSummary: summary as unknown as Prisma.InputJsonValue, inputRevision, inputsAt },
      });
      if (moved.count !== 1) throw new RunNotRunningError(runId);
      // written in batches: one statement per 1,000 rows keeps each INSERT small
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
        expectedCostMinor: r.expectedCostMinor,
        costCurrency: r.costCurrency,
        forecast: r.forecast as unknown as Prisma.InputJsonValue,
        backtest: r.backtest === null ? Prisma.JsonNull : (r.backtest as unknown as Prisma.InputJsonValue),
        quality: r.quality as unknown as Prisma.InputJsonValue,
        replenishment: { ...r.replenishment, expectedCostMinor: r.replenishment.expectedCostMinor?.toString() ?? null } as unknown as Prisma.InputJsonValue,
        explanation: r.explanation as unknown as Prisma.InputJsonValue,
      }));
      for (let i = 0; i < rows.length; i += 1000) await tx.forecastResult.createMany({ data: rows.slice(i, i + 1000) });
      await tx.auditEvent.createMany({
        data: { storeId, actorType: "SYSTEM", action: "forecast.run_completed", resource: "forecast_run", resourceId: runId, afterHash: sha(JSON.stringify(summary)) },
      });
      return "published";
    },
    { timeout: FINISH_TX_TIMEOUT_MS, maxWait: 10_000 },
  );
}

export async function markRunFailed(db: Db, runId: string, storeId: string, code: string) {
  await db.$transaction(async (tx) => {
    const moved = await tx.forecastRun.updateMany({
      where: { id: runId, storeId, status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "FAILED", errorCode: code, completedAt: new Date() },
    });
    if (moved.count === 1) {
      await tx.auditEvent.createMany({ data: { storeId, actorType: "SYSTEM", action: "forecast.run_failed", resource: "forecast_run", resourceId: runId, afterHash: sha(code) } });
    }
  });
}

/**
 * Creates a QUEUED run and its outbox job in one transaction. dedupeKey makes the job itself idempotent; the
 * caller decides whether a new run is wanted at all (see queueOrReuseRun).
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
 * Serialises "is a run already queued?" per store. This is its OWN lock, not the store lock of the web app:
 * callers often hold the store row already (a revision trigger or finishRun), and a receipt holds the store lock
 * while it waits for that row. Waiting for the store lock here deadlocked (40P01, found in M3.1). Lock order is
 * store lock → store row → forecast queue; nothing is locked after this one, so it cannot be part of a cycle.
 */
export async function lockForecastQueue(tx: Prisma.TransactionClient, storeId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('forecast-queue'), hashtext(${storeId}))`;
}

/**
 * Coalescing: a QUEUED run for the same store and day has not read its inputs yet, so it will see any change
 * made before it starts. Reuse it instead of queueing another. A RUNNING run may already have read old data,
 * so it is not reused. Callers hold lockForecastQueue().
 */
export async function queueOrReuseRun(
  tx: Prisma.TransactionClient,
  args: { storeId: string; asOf: YMD; trigger: "MANUAL" | "SETTINGS_CHANGE" | "DATA_CHANGE"; requestedBy: string | null; dedupeKey: string },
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
 * The newest finished run is the one with the newest inputs (highest revision). Completion time breaks ties between
 * runs of the same revision. A run can only be DONE when its revision was the store's current one at publication,
 * so a late-finishing old run cannot be DONE with a revision older than a published newer one.
 */
export async function latestDoneRun(db: Db, storeId: string) {
  return db.forecastRun.findFirst({
    where: { storeId, status: "DONE" },
    orderBy: [{ inputRevision: { sort: "desc", nulls: "last" } }, { completedAt: "desc" }],
  });
}

/**
 * True when the store's inputs changed after the latest finished run read them. A finished run without a recorded
 * revision (written before M2.1) counts as stale, so the store is recomputed once.
 */
export async function isStale(db: Db, storeId: string): Promise<boolean> {
  const store = await db.store.findUnique({ where: { id: storeId }, select: { dataRevision: true } });
  if (!store) return true;
  return staleAgainst(store, await latestDoneRun(db, storeId));
}

/** The same answer from records that were read already. */
export const staleAgainst = (store: { dataRevision: number }, last: { inputRevision: number | null } | null) => !last || last.inputRevision !== store.dataRevision;
