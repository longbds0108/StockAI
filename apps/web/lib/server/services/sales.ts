import { randomUUID } from "node:crypto";
import { isUniqueViolation } from "@stockai/db";
import { saleAmount } from "@stockai/domain";
import { AppError, DEFAULT_CURRENCY, type DailySalesInput } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { storeI18n } from "../text";
import { recordAudit } from "./audit";
import { recordCosts, type CostedMovement } from "./costs";
import { applyMovement } from "./inventory";
import { lockStoreRow, withStoreLock } from "./procurement-common";

/**
 * Daily sales without a POS (spec P0-03): the owner types what sold on a day. The row goes into
 * daily_sales (source MANUAL) for forecasting; with deductStock it also writes SALE movements so the
 * stock goes down, in the same transaction (all or nothing). An existing MANUAL day is never
 * overwritten. Zero is a real value ("sold none"), distinct from "not recorded".
 */
const MAX_DAYS_BACK = 60;

export type DailySalesResult = { date: string; recorded: number; movements: number; batchId: string; /** lines sold without a known price: revenue stays incomplete */ withoutPrice: number };

const dayFormat = new Map<string, Intl.DateTimeFormat>();
export function storeToday(timezone: string, now = new Date()): string {
  // one formatter per time zone: creating one takes about 0.05 ms, and the sales page asks once per product
  let f = dayFormat.get(timezone);
  if (!f) dayFormat.set(timezone, (f = new Intl.DateTimeFormat("en-CA", { timeZone: timezone })));
  return f.format(now);
}

type ShelfPrice = { priceMinor: bigint | null; priceSince: Date | null; updatedAt: Date };
/** The first day on which today's shelf price is known to have been in force, in the store's calendar. */
export const shelfPriceSince = (p: Omit<ShelfPrice, "priceMinor">, timezone: string) => storeToday(timezone, p.priceSince ?? p.updatedAt);
/** Today's shelf price may stand for a past day only if it was already in force on that day. */
const shelfPriceOn = (p: ShelfPrice, date: string, timezone: string) => (p.priceMinor !== null && shelfPriceSince(p, timezone) <= date ? p.priceMinor : null);

export async function recordDailySales(access: StoreAccess, input: DailySalesInput, requestId?: string): Promise<DailySalesResult> {
  if (input.deductStock && !hasPermission(access, "inventory.move")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const db = getDb();
  const store = await db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true } });
  const today = storeToday(store.timezone);
  const oldest = new Date(new Date(`${today}T00:00:00Z`).getTime() - MAX_DAYS_BACK * 86_400_000).toISOString().slice(0, 10);
  if (input.date > today) throw new AppError("VALIDATION_FAILED", "Date is in the future", [{ path: "date", message: "Date is in the future" }]);
  if (input.date < oldest) throw new AppError("VALIDATION_FAILED", "Date is too old", [{ path: "date", message: `At most ${MAX_DAYS_BACK} days back` }]);
  const day = new Date(`${input.date}T00:00:00Z`);
  const batchId = randomUUID();

  // Two submissions for the same day at the same moment: the store lock queues them without holding a pool
  // connection while waiting (ADR-003). The second one then sees the first one's rows and gets DAILY_SALE_EXISTS.
  // The unique index (store, product, date, source, snapshot_version) is the last guard.
  return withStoreLock(access.storeId, async (tx) => {
    await lockStoreRow(tx, access.storeId);
    const ids = input.lines.map((l) => l.productId);
    const products = await tx.product.findMany({ where: { storeId: access.storeId, id: { in: ids } }, select: { id: true, name: true, priceMinor: true, priceCurrency: true, priceSince: true, updatedAt: true } });
    if (products.length !== ids.length) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "lines.productId", message: "Unknown product" }]);
    const names = new Map(products.map((p) => [p.id, p.name]));
    const byId = new Map(products.map((p) => [p.id, p]));
    const saleIds = input.lines.map(() => randomUUID());
    // the price is stored with the sale: a later change of the shelf price never changes this day's revenue
    const amounts = input.lines.flatMap((l, i) => {
      const p = byId.get(l.productId)!;
      // a shelf price from before USDC (ADR-008) stands for no new sale
      const shelf = l.unitPriceMinor === undefined && p.priceCurrency === DEFAULT_CURRENCY ? shelfPriceOn(p, input.date, store.timezone) : null;
      const unit = shelf ?? (l.unitPriceMinor == null ? null : BigInt(l.unitPriceMinor));
      if (unit === null) return [];
      let a: ReturnType<typeof saleAmount>;
      try {
        a = saleAmount(unit, l.qty, BigInt(l.discountMinor ?? 0));
      } catch {
        throw new AppError("VALIDATION_FAILED", "The discount is more than the sale", [{ path: `lines.${i}.discountMinor`, message: "More than the sale" }]);
      }
      return [{ storeId: access.storeId, productId: l.productId, saleId: saleIds[i]!, qty: l.qty, currency: DEFAULT_CURRENCY, unitPriceMinor: unit, grossMinor: a.gross, discountMinor: a.discount, netMinor: a.net, source: shelf !== null ? "SHELF_PRICE" : "ENTERED", actorId: access.userId }];
    });

    const existing = await tx.dailySale.findMany({ where: { storeId: access.storeId, date: day, source: "MANUAL", productId: { in: ids } }, select: { productId: true } });
    if (existing.length) {
      throw new AppError("DAILY_SALE_EXISTS", "Sales for this day were already recorded", { products: existing.map((e) => names.get(e.productId)) });
    }
    await tx.dailySale.createMany({
      data: input.lines.map((l, i) => ({
        id: saleIds[i]!,
        storeId: access.storeId,
        productId: l.productId,
        date: day,
        qty: l.qty,
        source: "MANUAL" as const,
        provenance: `manual:${batchId}`,
        actorId: access.userId,
      })),
    });
    await tx.saleAmount.createMany({ data: amounts });
    const sold: CostedMovement[] = [];
    if (input.deductStock) {
      const reason = (await storeI18n(access.storeId, tx)).t("reason.dailySales", { date: input.date });
      for (const [i, l] of input.lines.entries()) {
        if (l.qty === 0) continue;
        try {
          const movement = await applyMovement(tx, {
            storeId: access.storeId,
            productId: l.productId,
            type: "SALE",
            delta: -l.qty,
            sourceType: "MANUAL",
            sourceId: batchId,
            sourceLine: i,
            actorId: access.userId,
            reason,
          });
          sold.push({ movement });
        } catch (err) {
          if ((err as { code?: string }).code === "INSUFFICIENT_STOCK") {
            throw new AppError("INSUFFICIENT_STOCK", "Not enough stock", { product: names.get(l.productId), productId: l.productId });
          }
          throw err;
        }
      }
      await recordCosts(tx, access.storeId, sold);
    }
    const priced = new Set(amounts.map((a) => a.productId));
    const result = { date: input.date, recorded: input.lines.length, movements: sold.length, batchId, withoutPrice: input.lines.filter((l) => l.qty > 0 && !priced.has(l.productId)).length };
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "sales.record", resource: "daily_sales", resourceId: batchId, after: result, requestId });
    return result;
  }).catch((err: unknown) => {
    if (isUniqueViolation(err)) throw new AppError("DAILY_SALE_EXISTS", "Sales for this day were already recorded", {});
    throw err;
  });
}
