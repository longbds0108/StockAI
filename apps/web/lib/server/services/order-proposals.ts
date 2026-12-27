import { latestDoneRun } from "@stockai/forecast/db";
import { DEFAULT_CURRENCY } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { getBudget } from "./budget";
import { OPEN_ORDER_STATUSES } from "../procurement/state";

/**
 * Draft orders the reorder suggestions would make (specification 5.3, 5.4): the quantity of the forecast, never under
 * the supplier's minimum, at the lowest confirmed USDC price, one proposal for each quote. Computed here and only read:
 * a person opens a proposal, can change it, and presses the button that creates the draft. The assistant shows these
 * same proposals and cannot alter them.
 */
export async function orderProposals(access: StoreAccess, limit = 3) {
  if (!hasPermission(access, "order.create")) return [];
  const db = getDb();
  const run = await latestDoneRun(db, access.storeId);
  if (!run) return [];
  const results = await db.forecastResult.findMany({ where: { runId: run.id, storeId: access.storeId }, select: { productId: true, replenishment: true } });
  const wanted = new Map(
    results
      .map((r) => [r.productId, r.replenishment as unknown as { orderRecommended: boolean; reorderQty: number }] as const)
      .filter(([, r]) => r.orderRecommended && r.reorderQty > 0)
      .map(([id, r]) => [id, r.reorderQty]),
  );
  if (wanted.size === 0) return [];
  const ids = [...wanted.keys()];
  // a product already on an open order would be refused when the draft is created
  const busy = await db.purchaseOrderLine.findMany({ where: { storeId: access.storeId, productId: { in: ids }, order: { status: { in: [...OPEN_ORDER_STATUSES] } } }, select: { productId: true } });
  for (const b of busy) wanted.delete(b.productId);
  const lines = await db.quoteLine.findMany({
    where: { storeId: access.storeId, productId: { in: [...wanted.keys()] }, product: { active: true }, quote: { status: "CONFIRMED", currency: DEFAULT_CURRENCY, expiresAt: { gt: new Date() } } },
    include: { product: { select: { name: true, baseUnit: true } }, quote: { select: { id: true, shippingFeeMinor: true, supplier: { select: { id: true, name: true } } } } },
  });
  const cost = (l: (typeof lines)[number]) => l.unitPriceMinor * BigInt(Math.max(wanted.get(l.productId)!, l.moqUnits));
  const best = new Map<string, (typeof lines)[number]>();
  for (const l of lines) {
    const b = best.get(l.productId);
    if (!b || cost(l) < cost(b) || (cost(l) === cost(b) && l.quoteId < b.quoteId)) best.set(l.productId, l);
  }
  const byQuote = Map.groupBy([...best.values()], (l) => l.quoteId);
  const left = hasPermission(access, "finance.read") ? (await getBudget(access)).spendableMinor : null;
  return [...byQuote.values()]
    .map((group) => {
      const total = group.reduce((n, l) => n + cost(l), group[0]!.quote.shippingFeeMinor);
      return {
        quoteId: group[0]!.quoteId,
        supplierName: group[0]!.quote.supplier.name,
        currency: DEFAULT_CURRENCY,
        lines: group.map((l) => ({ productId: l.productId, name: l.product.name, baseUnit: l.product.baseUnit, qty: Math.max(wanted.get(l.productId)!, l.moqUnits), raisedToMinimum: l.moqUnits > wanted.get(l.productId)! })),
        totalMinor: total.toString(),
        overBudget: left != null && total > BigInt(left),
      };
    })
    .sort((a, b) => b.lines.length - a.lines.length || a.quoteId.localeCompare(b.quoteId))
    .slice(0, limit);
}
export type OrderProposal = Awaited<ReturnType<typeof orderProposals>>[number];
