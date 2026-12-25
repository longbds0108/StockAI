import { applyCost, EMPTY_COST, lineCost, setCost, type CostEntry, type CostGap, type CostState, type CostStep } from "@stockai/domain";
import { Prisma } from "@stockai/db";
import { AppError, isCurrencyCode, LEGACY_CURRENCY, type ProductCostInput } from "@stockai/shared";
import { getDb } from "../db";
import { isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";

/**
 * Cost side of the stock ledger (M3.2 hardening): moving weighted average, rules in @stockai/domain/costing.
 *
 * Every movement gets exactly one cost entry, written in the same transaction as the movement, in ledger order. The
 * caller already holds the row lock of the product's balance (applyMovement), so entries of one product are serialised;
 * (product, seq) and movement_id are unique as a second guard.
 *
 * Movements written before this feature, or by the previous release during a deployment, have no entry. They are caught
 * up from what was recorded at the time (order and invoice prices), never from a guess: no recorded price = unknown.
 */
type Tx = Prisma.TransactionClient;
type MovementRow = Prisma.InventoryMovementGetPayload<object>;
type PurchaseCost = NonNullable<CostStep["cost"]>;
export type CostedMovement = { movement: MovementRow; /** what the goods cost in total, if recorded */ cost?: PurchaseCost | null };

/** Goods received on an order cost the agreed price. The delivery fee is not part of it (docs/evidence/M3.2-hardening.md). */
export const orderLineCost = (currency: string, unitPriceMinor: bigint, qty: number): PurchaseCost => ({ currency, minor: unitPriceMinor * BigInt(qty), basis: "PURCHASE_ORDER" });

/** The confirmed invoice line: unit price × quantity, or the line total when only that was entered. */
export function invoiceLineCost(currency: string | undefined, line: { qty: number; unitCostMinor?: string | null; lineTotalMinor?: string | null } | undefined): PurchaseCost | null {
  const code = currency ?? LEGACY_CURRENCY;
  if (!line || !isCurrencyCode(code)) return null;
  if (line.unitCostMinor != null) return { currency: code, minor: lineCost(BigInt(line.unitCostMinor), line.qty), basis: "INVOICE" };
  if (line.lineTotalMinor != null) return { currency: code, minor: BigInt(line.lineTotalMinor), basis: "INVOICE" };
  return null;
}

type CostRow = Prisma.InventoryCostGetPayload<object>;
const toState = (r: CostRow): CostState => ({ qty: r.qty, value: r.valueMinor, currency: r.currency, gap: r.gap as CostGap | null, lastValue: r.lastValueMinor, lastQty: r.lastQty });

/** Writes the cost entries of the movements just made. Call once per transaction, after the last applyMovement(). */
export async function recordCosts(tx: Tx, storeId: string, items: CostedMovement[]): Promise<void> {
  if (items.length) await costMovements(tx, storeId, [...new Set(items.map((i) => i.movement.productId))], items);
}

async function costMovements(tx: Tx, storeId: string, productIds: string[], items: CostedMovement[]) {
  const states = new Map((await tx.inventoryCost.findMany({ where: { storeId, productId: { in: productIds } } })).map((r) => [r.productId, { seq: r.seq, state: toState(r) }]));
  const queue = new Map<string, MovementRow[]>();
  for (const { movement } of items) queue.set(movement.productId, [...(queue.get(movement.productId) ?? []), movement]);

  // the usual case continues where the last entry stopped; anything else is caught up from the ledger
  const behind = productIds.filter((id) => {
    const first = queue.get(id)?.[0];
    const known = states.get(id);
    return !known || !first || known.state.qty !== first.balanceAfter - first.delta;
  });
  const given = new Map(items.map((i) => [i.movement.id, i.cost ?? null]));
  if (behind.length) {
    const open = await tx.inventoryMovement.findMany({
      where: { storeId, productId: { in: behind }, costEntry: { is: null } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const id of behind) queue.set(id, inLedgerOrder(open.filter((m) => m.productId === id), states.get(id)?.state.qty ?? 0));
    const old = open.filter((m) => !given.has(m.id));
    for (const [id, cost] of await recordedCosts(tx, storeId, old)) given.set(id, cost);
  }

  const all = [...queue.values()].flat();
  const corrected = all.flatMap((m) => (m.correctsId ? [m.correctsId] : []));
  const effects = new Map(
    corrected.length
      ? (await tx.inventoryCostEntry.findMany({ where: { storeId, movementId: { in: corrected } }, select: { movementId: true, valueDelta: true, currency: true } })).map((e) => [e.movementId!, e])
      : [],
  );
  const entries: Prisma.InventoryCostEntryCreateManyInput[] = [];
  for (const [productId, movements] of queue) {
    let { seq, state } = states.get(productId) ?? { seq: 0, state: EMPTY_COST };
    for (const m of movements) {
      const orig = m.correctsId ? effects.get(m.correctsId) : undefined;
      const r = step(state, m, given.get(m.id) ?? null, orig?.valueDelta != null ? { currency: orig.currency!, minor: orig.valueDelta } : null);
      state = r.state;
      seq += 1;
      effects.set(m.id, { movementId: m.id, valueDelta: r.entry.valueDelta, currency: r.entry.currency });
      entries.push({
        storeId, productId, seq, movementId: m.id, basis: r.entry.basis, qtyDelta: m.delta, currency: r.entry.currency,
        valueDelta: r.entry.valueDelta, qtyAfter: state.qty, valueAfter: state.value, actorId: m.actorId,
      });
    }
    states.set(productId, { seq, state });
  }
  for (let i = 0; i < entries.length; i += 1000) await tx.inventoryCostEntry.createMany({ data: entries.slice(i, i + 1000) });
  await saveStates(tx, storeId, [...queue.keys()].filter((id) => queue.get(id)!.length).map((id) => ({ productId: id, ...states.get(id)! })));
}

/** One movement. A ledger that does not add up (it always should) gives an unknown cost, not a wrong one. */
function step(state: CostState, m: MovementRow, cost: PurchaseCost | null, reverses: CostStep["reverses"]): { state: CostState; entry: CostEntry } {
  if (state.qty === m.balanceAfter - m.delta) return applyCost(state, { type: m.type, delta: m.delta, cost, reverses });
  return {
    state: m.balanceAfter === 0 ? EMPTY_COST : { ...EMPTY_COST, qty: m.balanceAfter, value: null, gap: "COST_MISSING" },
    entry: { delta: m.delta, valueDelta: cost?.minor ?? null, currency: cost?.currency ?? null, basis: cost?.basis ?? "UNKNOWN" },
  };
}

/** Rows written in one transaction can share a timestamp: the running balance tells their order. */
function inLedgerOrder(rows: MovementRow[], start: number): MovementRow[] {
  const left = [...rows];
  const out: MovementRow[] = [];
  let qty = start;
  while (left.length) {
    const i = Math.max(0, left.findIndex((m) => m.balanceAfter - m.delta === qty));
    const [m] = left.splice(i, 1);
    out.push(m!);
    qty = m!.balanceAfter;
  }
  return out;
}

/** What older purchases cost, read from the order or the confirmed invoice they came from. */
async function recordedCosts(tx: Tx, storeId: string, movements: MovementRow[]): Promise<Map<string, PurchaseCost | null>> {
  const out = new Map<string, PurchaseCost | null>();
  const receipts = movements.filter((m) => m.type === "RECEIPT" && m.sourceType === "PURCHASE");
  const invoices = movements.filter((m) => m.type === "RECEIPT" && m.sourceType === "DOCUMENT");
  if (receipts.length) {
    const lines = await tx.receiptLine.findMany({
      where: { storeId, receiptId: { in: [...new Set(receipts.map((m) => m.sourceId))] } },
      select: { receiptId: true, productId: true, orderLine: { select: { unitPriceMinor: true } }, receipt: { select: { order: { select: { currency: true } } } } },
    });
    const by = new Map(lines.map((l) => [`${l.receiptId}|${l.productId}`, l]));
    for (const m of receipts) {
      const l = by.get(`${m.sourceId}|${m.productId}`);
      if (l) out.set(m.id, orderLineCost(l.receipt.order.currency, l.orderLine.unitPriceMinor, m.delta));
    }
  }
  if (invoices.length) {
    const drafts = await tx.extractionDraft.findMany({
      where: { storeId, status: "CONFIRMED", documentId: { in: [...new Set(invoices.map((m) => m.sourceId))] } },
      select: { documentId: true, validatedJson: true },
    });
    const by = new Map(drafts.map((d) => [d.documentId, d.validatedJson as unknown as { currency?: string; lines?: Parameters<typeof invoiceLineCost>[1][] }]));
    for (const m of invoices) {
      const d = by.get(m.sourceId);
      out.set(m.id, invoiceLineCost(d?.currency, d?.lines?.[m.sourceLine]));
    }
  }
  return out;
}

async function saveStates(tx: Tx, storeId: string, rows: { productId: string; seq: number; state: CostState }[]) {
  for (let i = 0; i < rows.length; i += 1000) {
    const values = rows.slice(i, i + 1000).map(
      ({ productId, seq, state: s }) =>
        Prisma.sql`(${productId}::uuid, ${storeId}::uuid, ${seq}::int, ${s.qty}::int, ${s.value}::bigint, ${s.currency}::text, ${s.gap}::text, ${s.lastValue}::bigint, ${s.lastQty}::int, now())`,
    );
    await tx.$executeRaw`
      INSERT INTO inventory_costs (product_id, store_id, seq, qty, value_minor, currency, gap, last_value_minor, last_qty, updated_at)
      VALUES ${Prisma.join(values)}
      ON CONFLICT (product_id, store_id) DO UPDATE
         SET seq = EXCLUDED.seq, qty = EXCLUDED.qty, value_minor = EXCLUDED.value_minor, currency = EXCLUDED.currency, gap = EXCLUDED.gap,
             last_value_minor = EXCLUDED.last_value_minor, last_qty = EXCLUDED.last_qty, updated_at = now()`;
  }
}

/* ---------------- what a person can do ---------------- */

const lockBalances = (tx: Tx, storeId: string, ids: string[]) =>
  tx.$queryRaw<{ on_hand: number }[]>`SELECT on_hand FROM inventory_balances WHERE store_id = ${storeId}::uuid AND product_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY product_id FOR UPDATE`;

/** The owner or a manager enters what the stock on hand cost. The quantity does not change; the old figure stays in the history. */
export async function setProductCost(access: StoreAccess, productId: string, input: ProductCostInput, requestId?: string) {
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Product not found");
  return getDb().$transaction(async (tx) => {
    const product = await tx.product.findFirst({ where: { id: productId, storeId: access.storeId }, select: { id: true } });
    if (!product) throw new AppError("NOT_FOUND", "Product not found");
    const [balance] = await lockBalances(tx, access.storeId, [productId]);
    if (!balance || balance.on_hand <= 0) throw new AppError("VALIDATION_FAILED", "There is no stock to value", [{ path: "productId", message: "No stock on hand" }]);
    await costMovements(tx, access.storeId, [productId], []);
    const row = await tx.inventoryCost.findUnique({ where: { productId_storeId: { productId, storeId: access.storeId } } });
    // the figure is for the stock on hand; without a matching history nothing is known about its old value
    const before: CostState = row?.qty === balance.on_hand ? toState(row) : { ...EMPTY_COST, qty: balance.on_hand, value: null, gap: "COST_MISSING" };
    const { state, valueDelta } = setCost(before, { currency: input.currency, minor: BigInt(input.costMinor) }, input.perUnits);
    const seq = (row?.seq ?? 0) + 1;
    const entry = await tx.inventoryCostEntry.create({
      data: {
        storeId: access.storeId, productId, seq, movementId: null, basis: "ENTERED", qtyDelta: 0, currency: state.currency, valueDelta,
        qtyAfter: state.qty, valueAfter: state.value, reason: input.reason, actorId: access.userId,
      },
    });
    await saveStates(tx, access.storeId, [{ productId, seq, state }]);
    const result = { productId, qty: state.qty, currency: state.currency!, valueMinor: state.value!.toString() };
    await recordAudit(tx, {
      storeId: access.storeId, actorId: access.userId, action: "cost.set", resource: "inventory_cost", resourceId: entry.id, requestId,
      before: { valueMinor: before.value?.toString() ?? null, currency: before.currency },
      after: { ...result, costMinor: input.costMinor, perUnits: input.perUnits, reason: input.reason },
    });
    return result;
  });
}

/** products caught up in one request; the page asks again while some are left */
const SYNC_LIMIT = 500;
const behindSql = (storeId: string) => Prisma.sql`
  FROM inventory_balances b LEFT JOIN inventory_costs c ON c.product_id = b.product_id AND c.store_id = b.store_id
 WHERE b.store_id = ${storeId}::uuid AND ((c.product_id IS NULL AND b.on_hand > 0) OR c.qty <> b.on_hand)`;

/**
 * Works out costs for stock recorded before this feature, from the orders and invoices already in the system.
 * Safe to repeat: a movement can have one entry only.
 */
export async function syncStoreCosts(access: StoreAccess, requestId?: string): Promise<{ products: number; left: number }> {
  const db = getDb();
  const ids = (await db.$queryRaw<{ id: string }[]>`SELECT b.product_id AS id ${behindSql(access.storeId)} ORDER BY b.product_id LIMIT ${SYNC_LIMIT}`).map((r) => r.id);
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    await db.$transaction(
      async (tx) => {
        await lockBalances(tx, access.storeId, part);
        await costMovements(tx, access.storeId, part, []);
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }
  const [rest] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${behindSql(access.storeId)}`;
  if (ids.length) {
    await db.$transaction((tx) => recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "cost.sync", resource: "inventory_cost", resourceId: access.storeId, after: { products: ids.length, left: rest?.n ?? 0 }, requestId }));
  }
  return { products: ids.length, left: rest?.n ?? 0 };
}

/* ---------------- checks ---------------- */

/** Every cached cost equals its last entry and the stock on hand; a known value is the sum of what led to it. Should return nothing. */
export async function reconcileCosts(access: StoreAccess) {
  return getDb().$queryRaw<{ product_id: string }[]>`
    SELECT c.product_id
      FROM inventory_costs c
      JOIN inventory_balances b ON b.product_id = c.product_id AND b.store_id = c.store_id
      LEFT JOIN inventory_cost_entries e ON e.product_id = c.product_id AND e.seq = c.seq
     WHERE c.store_id = ${access.storeId}::uuid
       AND (c.qty <> b.on_hand OR e.id IS NULL OR e.qty_after <> c.qty OR e.value_after IS DISTINCT FROM c.value_minor
         OR c.seq <> (SELECT count(*) FROM inventory_cost_entries x WHERE x.product_id = c.product_id))`;
}
