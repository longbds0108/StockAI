import { cache } from "react";
import { paymentState, planWithinBudget, spendable, type PaymentEntry } from "@stockai/domain";
import { AppError, budgetSchema, DEFAULT_CURRENCY } from "@stockai/shared";
import type { z } from "zod";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { amountOut } from "../procurement/money";
import { HOLDS_ESCROW } from "../chain/states";
import { budgetRecord, latestForecast, storeRecord, vaultRecord } from "../store-records";
import { recordAudit } from "./audit";
import { ymdOf, type Tx } from "./procurement-common";
import { storeToday } from "./sales";

/**
 * What can still be spent on stock (specification 5.4), in USDC. "Available" is the free balance of the store's vault
 * when there is one, otherwise the figure the owner entered. StockAI never claims to know a bank balance.
 */
const COMMITTED = ["APPROVED", "SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "NEEDS_REVIEW", "RECEIVED", "CLOSED"] as const;

/** Approved orders whose money has not left yet. An order paid into escrow is no longer a commitment: its money is locked already. */
export async function unpaidCommitments(tx: Tx | ReturnType<typeof getDb>, storeId: string, excludeOrderId?: string, known?: { mode: string; timezone: string }) {
  const store = known ?? (await tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { mode: true, timezone: true } }));
  const arc = store.mode === "ARC_TESTNET";
  const orders = await tx.purchaseOrder.findMany({
    // a closed order of an Arc store has nothing left to pay; elsewhere it may still be on credit terms
    where: { storeId, currency: DEFAULT_CURRENCY, status: { in: arc ? COMMITTED.filter((s) => s !== "CLOSED") : [...COMMITTED] }, ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) },
    select: { id: true, number: true, status: true, totalMinor: true, shippingFeeMinor: true, lines: true, payments: true, escrowOrders: { select: { state: true } } },
  });
  const today = storeToday(store.timezone);
  return orders.flatMap((o) => {
    const minor = arc
      ? o.escrowOrders.some((e) => HOLDS_ESCROW.has(e.state) || e.state === "Settled" || e.state === "PartiallySettled" || e.state === "Refunded") ? 0n : o.totalMinor
      : paymentState(o, o.payments.map((p): PaymentEntry => ({ id: p.id, seq: p.seq, kind: p.kind as PaymentEntry["kind"], amountMinor: p.amountMinor, payableMinor: p.payableMinor, dueOn: p.dueOn && ymdOf(p.dueOn), voidsId: p.voidsId })), today).outstandingMinor;
    return minor > 0n ? [{ orderId: o.id, number: o.number, minor }] : [];
  });
}

function figuresOf(row: Awaited<ReturnType<typeof budgetRecord>>, vault: { state: unknown; syncedAt: Date | null } | null, open: Awaited<ReturnType<typeof unpaidCommitments>>) {
  const onChain = (vault?.state as { free?: string } | null)?.free;
  const available = onChain !== undefined ? BigInt(onChain) : (row?.availableMinor ?? null);
  const commitments = open.reduce((s, o) => s + o.minor, 0n);
  const reserve = row?.reserveMinor ?? 0n;
  return {
    source: onChain !== undefined ? ("VAULT" as const) : row ? ("OWNER" as const) : null,
    asOf: onChain !== undefined ? vault!.syncedAt : (row?.asOf ?? null),
    row,
    available,
    commitments,
    reserve,
    open,
    left: available === null ? null : spendable({ availableMinor: available, commitmentsMinor: commitments, reserveMinor: reserve }),
  };
}

/** Several cards of a page show the same figures: computed once for each page. */
const currentFigures = cache(async (storeId: string) => {
  const [row, vault, open] = await Promise.all([budgetRecord(storeId), vaultRecord(storeId), storeRecord(storeId).then((store) => unpaidCommitments(getDb(), storeId, undefined, store))]);
  return figuresOf(row, vault, open);
});

export async function getBudget(access: StoreAccess) {
  if (!hasPermission(access, "finance.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const b = await currentFigures(access.storeId);
  return {
    currency: DEFAULT_CURRENCY,
    /** VAULT: free balance on Arc Testnet. OWNER: entered by hand. null: nothing entered yet */
    source: b.source,
    asOf: b.asOf?.toISOString() ?? null,
    ...amountOut("available", b.available),
    ...amountOut("commitments", b.commitments),
    ...amountOut("reserve", b.reserve),
    ...amountOut("spendable", b.left),
    openOrders: b.open.map((o) => ({ orderId: o.orderId, number: o.number, minor: o.minor.toString() })),
    note: b.row?.note ?? null,
    version: b.row?.version ?? 0,
    canEdit: hasPermission(access, "order.approve"),
  };
}

export async function setBudget(access: StoreAccess, request: z.input<typeof budgetSchema>, requestId?: string) {
  if (!hasPermission(access, "order.approve")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const input = budgetSchema.parse(request);
  await getDb().$transaction(async (tx) => {
    const before = await tx.storeBudget.findUnique({ where: { storeId: access.storeId } });
    const data = { availableMinor: BigInt(input.availableMinor), reserveMinor: BigInt(input.reserveMinor), note: input.note || null, asOf: new Date(), updatedBy: access.userId };
    if ((before?.version ?? 0) !== input.expectedVersion) throw new AppError("VERSION_CONFLICT", "The budget was changed by someone else. Reload and try again.");
    if (before) {
      const { count } = await tx.storeBudget.updateMany({ where: { storeId: access.storeId, version: input.expectedVersion }, data: { ...data, version: { increment: 1 } } });
      if (count !== 1) throw new AppError("VERSION_CONFLICT", "The budget was changed by someone else. Reload and try again.");
    } else await tx.storeBudget.create({ data: { storeId: access.storeId, ...data } });
    const out = (r: { availableMinor: bigint; reserveMinor: bigint } | null) => (r ? { ...amountOut("available", r.availableMinor), ...amountOut("reserve", r.reserveMinor) } : undefined);
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "budget.set", resource: "store_budget", resourceId: access.storeId, before: out(before), after: out(data), requestId });
  });
  return getBudget(access);
}

/** Approving an order may not take the store below zero. Without a budget nothing is checked. The owner can correct the estimate, not skip the check. */
export async function assertWithinBudget(tx: Tx, access: StoreAccess, order: { id: string; currency: string; totalMinor: bigint }) {
  if (order.currency !== DEFAULT_CURRENCY) return;
  // one after the other: inside a transaction there is a single connection
  const row = await tx.storeBudget.findUnique({ where: { storeId: access.storeId } });
  const vault = await tx.chainVault.findUnique({ where: { storeId: access.storeId }, select: { state: true, syncedAt: true } });
  const b = figuresOf(row, vault, await unpaidCommitments(tx, access.storeId, order.id));
  if (b.left !== null && order.totalMinor > b.left) {
    throw new AppError("OVER_BUDGET", "This order is more than what is left in the budget", { spendableMinor: b.left.toString(), totalMinor: order.totalMinor.toString() });
  }
}

/**
 * The reorder suggestions of the latest forecast, most urgent first, against what can still be spent. The price is the
 * cheapest valid USDC quote for that quantity, else the last confirmed invoice price in USDC. Delivery fees are not in it.
 */
export async function restockPlan(access: StoreAccess) {
  const db = getDb();
  const showMoney = hasPermission(access, "finance.read");
  const run = await latestForecast(access.storeId);
  if (!run) return null;
  const [b, rows] = await Promise.all([currentFigures(access.storeId), db.$queryRaw<{ product_id: string; qty: number; risk: string; quote: bigint | null; invoice: bigint | null }[]>`
    SELECT fr.product_id, fr.reorder_qty AS qty, fr.risk::text,
           (SELECT min(l.unit_price_vnd) FROM quote_lines l JOIN quotes q ON q.id = l.quote_id
             WHERE l.product_id = fr.product_id AND l.store_id = fr.store_id AND q.status = 'CONFIRMED' AND q.currency = 'USDC'
               AND q.expires_at > now() AND l.moq_units <= fr.reorder_qty) AS quote,
           CASE WHEN fr.cost_currency = 'USDC' THEN fr.expected_cost_vnd END AS invoice
      FROM forecast_results fr
     WHERE fr.store_id = ${access.storeId}::uuid AND fr.run_id = ${run.id}::uuid AND fr.replenishment ->> 'orderRecommended' = 'true'
     ORDER BY CASE fr.risk::text WHEN 'STOCKOUT' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, fr.days_of_supply ASC NULLS LAST, fr.product_id`]);
  const items = rows.map((r) => ({ id: r.product_id, costMinor: r.quote !== null ? r.quote * BigInt(r.qty) : r.invoice, source: r.quote !== null ? ("QUOTE" as const) : r.invoice !== null ? ("INVOICE" as const) : null }));
  const plan = planWithinBudget(items, b.left);
  return {
    asOf: ymdOf(run.asOf),
    hasBudget: b.left !== null,
    ...amountOut("spendable", showMoney ? b.left : null),
    ...amountOut("total", plan.totalMinor),
    ...amountOut("fits", plan.fitsMinor),
    withoutPrice: plan.unknown,
    items: Object.fromEntries(items.map((i) => [i.id, { status: plan.status.get(i.id)!, costMinor: i.costMinor?.toString() ?? null, source: i.source }])),
  };
}
