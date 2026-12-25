import { randomUUID } from "node:crypto";
import { isStale, signedDelta, stockStatus, type StockStatus } from "@stockai/domain";
import { isUniqueViolation, Prisma, RECONCILE_JOB, stockDifferences } from "@stockai/db";
import { AppError, type RecordCountInput, type RecordMovementInput } from "@stockai/shared";
import { getDb } from "../db";
import { isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { recordCosts } from "./costs";
import { lockStoreRow } from "./procurement-common";

type Tx = Prisma.TransactionClient;
type MovementType = Prisma.InventoryMovementCreateInput["type"];
type MovementSource = Prisma.InventoryMovementCreateInput["sourceType"];

export type MovementDto = {
  id: string;
  productId: string;
  type: MovementType;
  delta: number;
  balanceAfter: number;
  happenedAt: string;
  sourceType: MovementSource;
  sourceId: string;
  sourceLine: number;
  actorId: string | null;
  reason: string | null;
  correctsId: string | null;
  createdAt: string;
};

export type InventoryRowDto = {
  productId: string;
  sku: string;
  name: string;
  barcode: string | null;
  baseUnit: string;
  packSize: number;
  safetyStock: number;
  /** null when no stock has been recorded for the product yet */
  onHand: number | null;
  /** 0 when there is no stock record yet; send it back as expectedVersion when counting */
  version: number;
  lastCountedAt: string | null;
  updatedAt: string | null;
  stale: boolean;
  status: StockStatus;
};

type MovementRow = Prisma.InventoryMovementGetPayload<object>;
const toMovementDto = (m: MovementRow): MovementDto => ({
  id: m.id,
  productId: m.productId,
  type: m.type,
  delta: m.delta,
  balanceAfter: m.balanceAfter,
  happenedAt: m.happenedAt.toISOString(),
  sourceType: m.sourceType,
  sourceId: m.sourceId,
  sourceLine: m.sourceLine,
  actorId: m.actorId,
  reason: m.reason,
  correctsId: m.correctsId,
  createdAt: m.createdAt.toISOString(),
});

/* ---------------- the one place stock changes ---------------- */

export type LedgerEntry = {
  storeId: string;
  productId: string;
  type: MovementType;
  delta: number;
  sourceType: MovementSource;
  sourceId: string;
  sourceLine?: number;
  actorId: string | null;
  reason?: string | null;
  happenedAt?: Date;
  correctsId?: string | null;
  /**
   * Optimistic concurrency for counts: the balance version the caller saw (0 = no record yet).
   * When set, the write only succeeds if the balance is still at that version.
   */
  expectedVersion?: number;
  markCounted?: boolean;
};

/**
 * Applies one ledger entry inside the caller's transaction: updates the cached balance with a single
 * guarded statement (row lock, never below zero, optional version check), then appends the movement.
 * A duplicate source tuple raises a unique violation, which rolls the whole transaction back.
 * The caller then passes its movements to recordCosts() once, in the same transaction.
 * The recording time comes from the database, read while the balance row is locked: for one product the order of
 * created_at is the order of the ledger, whichever server wrote the line. Corrections rely on it (countedSince).
 */
export async function applyMovement(tx: Tx, e: LedgerEntry): Promise<MovementRow> {
  if (!Number.isSafeInteger(e.delta) || e.delta === 0) throw new AppError("VALIDATION_FAILED", "Movement must change stock");
  const counted = e.markCounted ? Prisma.sql`now()` : Prisma.sql`NULL`;

  let rows: { on_hand: number; version: number; at: Date }[];
  if (e.expectedVersion === 0) {
    // first record for this product: only an insert is valid
    if (e.delta < 0) throw new AppError("INSUFFICIENT_STOCK", "Not enough stock");
    rows = await tx.$queryRaw`
      INSERT INTO inventory_balances (product_id, store_id, on_hand, version, last_counted_at, updated_at)
      VALUES (${e.productId}::uuid, ${e.storeId}::uuid, ${e.delta}, 1, ${counted}, now())
      ON CONFLICT (product_id, store_id) DO NOTHING
      RETURNING on_hand, version, clock_timestamp() AS at`;
    if (rows.length === 0) throw new AppError("VERSION_CONFLICT", "Stock changed since it was read");
  } else if (e.expectedVersion !== undefined) {
    rows = await tx.$queryRaw`
      UPDATE inventory_balances
         SET on_hand = on_hand + ${e.delta}, version = version + 1, updated_at = now(),
             last_counted_at = COALESCE(${counted}, last_counted_at)
       WHERE product_id = ${e.productId}::uuid AND store_id = ${e.storeId}::uuid
         AND version = ${e.expectedVersion} AND on_hand + ${e.delta} >= 0
      RETURNING on_hand, version, clock_timestamp() AS at`;
    if (rows.length === 0) throw new AppError("VERSION_CONFLICT", "Stock changed since it was read");
  } else if (e.delta < 0) {
    // removing stock: only an existing balance can be reduced, and never below zero
    rows = await tx.$queryRaw`
      UPDATE inventory_balances
         SET on_hand = on_hand + ${e.delta}, version = version + 1, updated_at = now(),
             last_counted_at = COALESCE(${counted}, last_counted_at)
       WHERE product_id = ${e.productId}::uuid AND store_id = ${e.storeId}::uuid AND on_hand + ${e.delta} >= 0
      RETURNING on_hand, version, clock_timestamp() AS at`;
    if (rows.length === 0) throw new AppError("INSUFFICIENT_STOCK", "Not enough stock");
  } else {
    rows = await tx.$queryRaw`
      INSERT INTO inventory_balances (product_id, store_id, on_hand, version, last_counted_at, updated_at)
      VALUES (${e.productId}::uuid, ${e.storeId}::uuid, ${e.delta}, 1, ${counted}, now())
      ON CONFLICT (product_id, store_id) DO UPDATE
         SET on_hand = inventory_balances.on_hand + ${e.delta},
             version = inventory_balances.version + 1,
             updated_at = now(),
             last_counted_at = COALESCE(${counted}, inventory_balances.last_counted_at)
      RETURNING on_hand, version, clock_timestamp() AS at`;
  }

  return tx.inventoryMovement.create({
    data: {
      storeId: e.storeId,
      productId: e.productId,
      type: e.type,
      delta: e.delta,
      balanceAfter: rows[0]!.on_hand,
      happenedAt: e.happenedAt ?? new Date(),
      sourceType: e.sourceType,
      sourceId: e.sourceId,
      sourceLine: e.sourceLine ?? 0,
      actorId: e.actorId,
      reason: e.reason ?? null,
      createdAt: rows[0]!.at,
      correctsId: e.correctsId ?? null,
    },
  });
}

async function requireProduct(tx: Tx, access: StoreAccess, productId: string) {
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Product not found");
  const p = await tx.product.findFirst({ where: { id: productId, storeId: access.storeId }, select: { id: true, active: true } });
  if (!p) throw new AppError("NOT_FOUND", "Product not found");
  return p;
}

/* ---------------- use cases ---------------- */

/** Records a manual movement (opening, receipt, sale total, shrinkage, returns). */
export async function recordMovement(access: StoreAccess, input: RecordMovementInput, requestId?: string): Promise<MovementDto> {
  const delta = signedDelta(input.type, input.qty);
  try {
    return await getDb().$transaction(async (tx) => {
      await requireProduct(tx, access, input.productId);
      if (input.type === "OPENING") {
        const existing = await tx.inventoryBalance.findUnique({
          where: { productId_storeId: { productId: input.productId, storeId: access.storeId } },
          select: { version: true },
        });
        // opening stock only for a product with no stock history; later fixes go through a count
        if (existing) throw new AppError("OPENING_EXISTS", "Opening stock already recorded");
      }
      await lockStoreRow(tx, access.storeId);
      const row = await applyMovement(tx, {
        storeId: access.storeId,
        productId: input.productId,
        type: input.type,
        delta,
        sourceType: "MANUAL",
        sourceId: randomUUID(),
        actorId: access.userId,
        reason: input.reason ?? null,
        happenedAt: input.happenedAt ? new Date(input.happenedAt) : undefined,
        ...(input.type === "OPENING" ? { expectedVersion: 0, markCounted: true } : {}),
      });
      const amount = input.amount && { currency: input.amount.currency, minor: BigInt(input.amount.minor) };
      const refund = input.type === "CUSTOMER_RETURN" ? amount : undefined;
      await recordCosts(tx, access.storeId, [{ movement: row, cost: amount && !refund ? { ...amount, basis: "ENTERED" } : null }]);
      if (refund) {
        await tx.saleAmount.create({
          data: { storeId: access.storeId, productId: input.productId, movementId: row.id, qty: input.qty, currency: refund.currency, grossMinor: refund.minor, netMinor: refund.minor, source: "ENTERED", actorId: access.userId },
        });
      }
      const dto = toMovementDto(row);
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "inventory.move",
        resource: "inventory_movement",
        resourceId: row.id,
        after: input.amount ? { ...dto, amount: input.amount } : dto,
        requestId,
      });
      return dto;
    });
  } catch (err) {
    if (input.type === "OPENING" && (isUniqueViolation(err) || (err as AppError)?.code === "VERSION_CONFLICT")) {
      throw new AppError("OPENING_EXISTS", "Opening stock already recorded");
    }
    throw err;
  }
}

export type CountResultDto = {
  countId: string;
  status: "APPLIED" | "NO_CHANGE";
  countedQty: number;
  expectedQty: number;
  movement: MovementDto | null;
};

/**
 * Records a physical count. The caller sends the balance version it saw; if stock changed since,
 * the count is rejected (409) so the person can recount instead of overwriting newer movements.
 */
export async function recordCount(access: StoreAccess, input: RecordCountInput, requestId?: string): Promise<CountResultDto> {
  return getDb().$transaction(async (tx) => {
    await requireProduct(tx, access, input.productId);
    const bal = await tx.inventoryBalance.findUnique({
      where: { productId_storeId: { productId: input.productId, storeId: access.storeId } },
    });
    const version = bal?.version ?? 0;
    const expectedQty = bal?.onHand ?? 0;
    if (version !== input.expectedVersion) {
      throw new AppError("VERSION_CONFLICT", "Stock changed since it was read", { currentVersion: version, currentQty: bal?.onHand ?? null });
    }
    const countId = randomUUID();
    const countedAt = input.countedAt ? new Date(input.countedAt) : new Date();
    const delta = input.countedQty - expectedQty;

    let movement: MovementRow | null = null;
    let recordedAt: Date;
    await lockStoreRow(tx, access.storeId);
    if (delta !== 0) {
      movement = await applyMovement(tx, {
        storeId: access.storeId,
        productId: input.productId,
        // the first figure ever recorded for a product is its opening stock
        type: bal ? "COUNT_ADJUSTMENT" : "OPENING",
        delta,
        sourceType: "COUNT",
        sourceId: countId,
        actorId: access.userId,
        happenedAt: countedAt,
        expectedVersion: version,
        markCounted: true,
      });
      await recordCosts(tx, access.storeId, [{ movement }]);
      recordedAt = movement.createdAt;
    } else if (bal) {
      const touched = await tx.$queryRaw<{ at: Date }[]>`
        UPDATE inventory_balances SET last_counted_at = clock_timestamp(), updated_at = now()
         WHERE product_id = ${input.productId}::uuid AND store_id = ${access.storeId}::uuid AND version = ${version}
        RETURNING clock_timestamp() AS at`;
      if (touched.length === 0) throw new AppError("VERSION_CONFLICT", "Stock changed since it was read");
      recordedAt = touched[0]!.at;
    } else {
      // counted zero for a product never recorded: create the record so it is no longer "unknown"
      const created = await tx.$queryRaw<{ at: Date }[]>`
        INSERT INTO inventory_balances (product_id, store_id, on_hand, version, last_counted_at, updated_at)
        VALUES (${input.productId}::uuid, ${access.storeId}::uuid, 0, 1, now(), now())
        ON CONFLICT (product_id, store_id) DO NOTHING RETURNING clock_timestamp() AS at`;
      if (created.length === 0) throw new AppError("VERSION_CONFLICT", "Stock changed since it was read");
      recordedAt = created[0]!.at;
    }

    await tx.inventoryCount.create({
      data: {
        id: countId,
        storeId: access.storeId,
        productId: input.productId,
        countedQty: input.countedQty,
        expectedQty,
        expectedVersion: version,
        status: movement ? "APPLIED" : "NO_CHANGE",
        countedAt,
        actorId: access.userId,
        movementId: movement?.id ?? null,
        createdAt: recordedAt,
      },
    });
    const result: CountResultDto = {
      countId,
      status: movement ? "APPLIED" : "NO_CHANGE",
      countedQty: input.countedQty,
      expectedQty,
      movement: movement ? toMovementDto(movement) : null,
    };
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "inventory.count",
      resource: "inventory_count",
      resourceId: countId,
      before: { onHand: bal?.onHand ?? null, version },
      after: result,
      requestId,
    });
    return result;
  });
}

export type CountSince = { countedQty: number; countedAt: string };

/**
 * For each of these movements, the latest count recorded after it, if any. Such a count set stock to what was really on
 * the shelf, so its adjustment already contains the opposite of every mistake before it. What counts is the order of
 * recording, not the time typed in. A count that was itself reversed no longer stands and is left out.
 */
export async function countedSince(db: Tx, storeId: string, movementIds: string[]): Promise<Map<string, CountSince>> {
  if (movementIds.length === 0) return new Map();
  const rows = await db.$queryRaw<{ id: string; counted_qty: number; counted_at: Date }[]>`
    SELECT DISTINCT ON (m.id) m.id, c.counted_qty, c.counted_at
      FROM inventory_movements m
      JOIN inventory_counts c ON c.store_id = m.store_id AND c.product_id = m.product_id AND c.created_at >= m.created_at
                             AND c.movement_id IS DISTINCT FROM m.id
     WHERE m.store_id = ${storeId}::uuid AND m.id IN (${Prisma.join(movementIds.map((id) => Prisma.sql`${id}::uuid`))})
       AND NOT EXISTS (SELECT 1 FROM inventory_movements r WHERE r.corrects_id = c.movement_id)
     ORDER BY m.id, c.created_at DESC`;
  return new Map(rows.map((r) => [r.id, { countedQty: r.counted_qty, countedAt: r.counted_at.toISOString() }]));
}

/**
 * Reverses one movement with a compensating CORRECTION entry. The original row is never edited.
 * Refused when the product was counted since: the way to put stock right is then another count.
 */
export async function correctMovement(access: StoreAccess, movementId: string, reason: string, requestId?: string): Promise<MovementDto> {
  if (!isUuid(movementId)) throw new AppError("NOT_FOUND", "Movement not found");
  try {
    return await getDb().$transaction(async (tx) => {
      const orig = await tx.inventoryMovement.findFirst({ where: { id: movementId, storeId: access.storeId } });
      if (!orig) throw new AppError("NOT_FOUND", "Movement not found");
      if (orig.type === "CORRECTION") throw new AppError("BAD_REQUEST", "A correction cannot be corrected; record a new movement instead");
      // the checks come after the lock: a count or a correction that is being saved right now is then seen, not overtaken
      await lockStoreRow(tx, access.storeId);
      const already = await tx.inventoryMovement.findFirst({ where: { correctsId: orig.id, storeId: access.storeId }, select: { id: true } });
      if (already) throw new AppError("ALREADY_CORRECTED", "This movement was already corrected");
      const count = (await countedSince(tx, access.storeId, [orig.id])).get(orig.id);
      if (count) throw new AppError("COUNTED_SINCE", "The product was counted after this movement; count it again instead", count);
      const row = await applyMovement(tx, {
        storeId: access.storeId,
        productId: orig.productId,
        type: "CORRECTION",
        delta: -orig.delta,
        sourceType: "MANUAL",
        sourceId: randomUUID(),
        actorId: access.userId,
        reason,
        correctsId: orig.id,
      });
      await recordCosts(tx, access.storeId, [{ movement: row }]);
      const dto = toMovementDto(row);
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "inventory.correct",
        resource: "inventory_movement",
        resourceId: row.id,
        before: toMovementDto(orig),
        after: dto,
        requestId,
      });
      return dto;
    });
  } catch (err) {
    if (isUniqueViolation(err, "corrects_id")) throw new AppError("ALREADY_CORRECTED", "This movement was already corrected");
    throw err;
  }
}

/* ---------------- reads ---------------- */

type InvRaw = {
  product_id: string;
  sku: string;
  name: string;
  barcode: string | null;
  base_unit: string;
  pack_size: number;
  safety_stock: number;
  on_hand: number | null;
  version: number | null;
  last_counted_at: Date | null;
  updated_at: Date | null;
};

const toInventoryRow = (r: InvRaw, now: Date): InventoryRowDto => ({
  productId: r.product_id,
  sku: r.sku,
  name: r.name,
  barcode: r.barcode,
  baseUnit: r.base_unit,
  packSize: r.pack_size,
  safetyStock: r.safety_stock,
  onHand: r.on_hand,
  version: r.version ?? 0,
  lastCountedAt: r.last_counted_at?.toISOString() ?? null,
  updatedAt: r.updated_at?.toISOString() ?? null,
  stale: isStale(r.last_counted_at, now),
  status: stockStatus(r.on_hand, r.safety_stock),
});

export const INVENTORY_FILTERS = ["all", "out", "low", "unknown", "stale"] as const;
export type InventoryFilter = (typeof INVENTORY_FILTERS)[number];

export async function listInventory(
  access: StoreAccess,
  opts: { limit: number; cursor?: string; q?: string; filter?: InventoryFilter; barcode?: string },
): Promise<{ items: InventoryRowDto[]; nextCursor: string | null }> {
  const db = getDb();
  const conds: Prisma.Sql[] = [Prisma.sql`p.store_id = ${access.storeId}::uuid`, Prisma.sql`p.active`];
  if (opts.barcode) conds.push(Prisma.sql`p.barcode = ${opts.barcode}`);
  if (opts.q) {
    const like = `%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(Prisma.sql`(p.name ILIKE ${like} OR p.sku ILIKE ${like} OR p.barcode ILIKE ${like})`);
  }
  switch (opts.filter) {
    case "out":
      conds.push(Prisma.sql`b.on_hand = 0`);
      break;
    case "low":
      conds.push(Prisma.sql`b.on_hand > 0 AND b.on_hand <= p.safety_stock`);
      break;
    case "unknown":
      conds.push(Prisma.sql`b.product_id IS NULL`);
      break;
    case "stale":
      conds.push(Prisma.sql`(b.last_counted_at IS NULL OR b.last_counted_at < now() - interval '7 days')`);
      break;
  }
  if (opts.cursor) {
    if (!isUuid(opts.cursor)) throw new AppError("BAD_REQUEST", "Invalid cursor");
    const c = await db.product.findFirst({ where: { id: opts.cursor, storeId: access.storeId }, select: { name: true, id: true } });
    if (!c) throw new AppError("BAD_REQUEST", "Invalid cursor");
    conds.push(Prisma.sql`(p.name, p.id) > (${c.name}, ${c.id}::uuid)`);
  }
  const rows = await db.$queryRaw<InvRaw[]>`
    SELECT p.id AS product_id, p.sku, p.name, p.barcode, p.base_unit, p.pack_size, p.safety_stock,
           b.on_hand, b.version, b.last_counted_at, b.updated_at
      FROM products p
      LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.store_id = p.store_id
     WHERE ${Prisma.join(conds, " AND ")}
     ORDER BY p.name, p.id
     LIMIT ${opts.limit + 1}`;
  const now = new Date();
  const page = rows.slice(0, opts.limit).map((r) => toInventoryRow(r, now));
  return { items: page, nextCursor: rows.length > opts.limit ? page[page.length - 1]!.productId : null };
}

export async function getInventoryItem(access: StoreAccess, productId: string): Promise<InventoryRowDto> {
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Product not found");
  const rows = await getDb().$queryRaw<InvRaw[]>`
    SELECT p.id AS product_id, p.sku, p.name, p.barcode, p.base_unit, p.pack_size, p.safety_stock,
           b.on_hand, b.version, b.last_counted_at, b.updated_at
      FROM products p
      LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.store_id = p.store_id
     WHERE p.store_id = ${access.storeId}::uuid AND p.id = ${productId}::uuid`;
  if (!rows[0]) throw new AppError("NOT_FOUND", "Product not found");
  return toInventoryRow(rows[0], new Date());
}

export async function listMovements(
  access: StoreAccess,
  productId: string,
  opts: { limit: number; cursor?: string },
): Promise<{ items: MovementDto[]; nextCursor: string | null }> {
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Product not found");
  const db = getDb();
  if (opts.cursor && (!isUuid(opts.cursor) || !(await db.inventoryMovement.findFirst({ where: { id: opts.cursor, storeId: access.storeId, productId }, select: { id: true } })))) {
    throw new AppError("BAD_REQUEST", "Invalid cursor");
  }
  const rows = await db.inventoryMovement.findMany({
    where: { storeId: access.storeId, productId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const page = rows.slice(0, opts.limit).map(toMovementDto);
  return { items: page, nextCursor: rows.length > opts.limit ? page[page.length - 1]!.id : null };
}

/** Ledger check: every cached balance equals the sum of its movements. Returns mismatches (should be none). */
export async function reconcileStore(access: StoreAccess) {
  return stockDifferences(getDb(), access.storeId);
}

export type StockCheckDto = { lastCheckedAt: string | null; open: { productId: string; name: string; onHand: string; ledgerSum: string; detectedAt: string; lastSeenAt: string }[] };

/**
 * What the worker's daily stock check found (spec 3.1.5), for the people who can put stock right. Read only: neither
 * figure is changed, because either could be the wrong one.
 */
export async function getStockCheck(access: StoreAccess): Promise<StockCheckDto> {
  const db = getDb();
  const [last, open] = await Promise.all([
    db.outboxJob.findFirst({ where: { storeId: access.storeId, type: RECONCILE_JOB, status: "DONE" }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
    db.stockMismatch.findMany({ where: { storeId: access.storeId, resolvedAt: null }, orderBy: { detectedAt: "asc" }, take: 50, include: { product: { select: { name: true } } } }),
  ]);
  return {
    lastCheckedAt: last?.updatedAt.toISOString() ?? null,
    open: open.map((m) => ({ productId: m.productId, name: m.product.name, onHand: m.onHand.toString(), ledgerSum: m.ledgerSum.toString(), detectedAt: m.detectedAt.toISOString(), lastSeenAt: m.lastSeenAt.toISOString() })),
  };
}
