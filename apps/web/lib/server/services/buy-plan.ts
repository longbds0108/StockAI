import { latestDoneRun } from "@stockai/forecast/db";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { OPEN_ORDER_STATUSES } from "../procurement/state";
import { getBudget } from "./budget";
import { listQuotes } from "./quotes";
import { getTreasury } from "./treasury";

/** Products that are on an order which is not finished: they cannot be ordered a second time meanwhile. */
export async function onOpenOrder(access: StoreAccess): Promise<Record<string, { id: string; number: string }>> {
  const lines = await getDb().purchaseOrderLine.findMany({ where: { storeId: access.storeId, order: { status: { in: [...OPEN_ORDER_STATUSES] } } }, select: { productId: true, order: { select: { id: true, number: true } } } });
  return Object.fromEntries(lines.map((l) => [l.productId, l.order]));
}

/**
 * Everything one purchase is decided with, read once for one page: the forecast's suggestion and its reason, the
 * prices suppliers confirmed, and what the store can spend. It changes nothing; the server checks the order again
 * when it is created and when it is approved.
 */
export async function getBuyPlan(access: StoreAccess, arc: boolean) {
  const db = getDb();
  const [quotes, run, busy, suppliers, budget, treasury] = await Promise.all([
    listQuotes(access),
    latestDoneRun(db, access.storeId),
    onOpenOrder(access),
    db.supplier.count({ where: { storeId: access.storeId } }),
    hasPermission(access, "finance.read") ? getBudget(access) : null,
    arc && hasPermission(access, "treasury.read") ? getTreasury(access) : null,
  ]);
  const usable = quotes.filter((q) => q.status === "CONFIRMED" && !q.expired);
  const results = run
    ? await db.forecastResult.findMany({ where: { runId: run.id, storeId: access.storeId }, select: { productId: true, onHand: true, daysOfSupply: true, replenishment: true, product: { select: { name: true, active: true } } } })
    : [];
  const needs = results.flatMap((r) => {
    const rep = r.replenishment as unknown as { orderRecommended: boolean; reorderQty: number };
    return rep.orderRecommended && rep.reorderQty > 0 && r.product.active && !busy[r.productId]
      ? [{ productId: r.productId, name: r.product.name, qty: rep.reorderQty, onHand: r.onHand === null ? null : Number(r.onHand), days: r.daysOfSupply === null ? null : Number(r.daysOfSupply) }]
      : [];
  });
  const v = treasury?.vault?.state ?? null;
  return {
    offers: usable.map((q) => ({
      id: q.id, supplierId: q.supplierId, supplierName: q.supplierName ?? "—", expiresAt: q.expiresAt, currency: q.currency, shippingFeeMinor: q.shippingFeeMinor ?? "0",
      lines: q.lines.map((l) => ({ productId: l.productId, name: l.productName ?? "—", sku: l.sku ?? "", baseUnit: l.baseUnit ?? "", unitPriceMinor: l.unitPriceMinor!, moq: l.moqUnits, leadDays: l.leadDays })),
    })),
    needs,
    busy,
    drafts: quotes.filter((q) => q.status === "DRAFT").length,
    suppliers,
    money: {
      spendableMinor: budget?.spendableMinor ?? null,
      vaultMinor: v?.freeMinor ?? null,
      maxOrderMinor: v && v.maxOrderMinor !== "0" ? v.maxOrderMinor : null,
      ceilingMinor: treasury?.ceilings?.maxOrderMinor ?? null,
      seesVault: treasury !== null,
    },
  };
}
export type BuyPlan = Awaited<ReturnType<typeof getBuyPlan>>;
