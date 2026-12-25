import { randomUUID } from "node:crypto";
import { isUniqueViolation } from "@stockai/db";
import { AppError, type DailySalesInput } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { storeI18n } from "../text";
import { recordAudit } from "./audit";
import { applyMovement } from "./inventory";
import { withStoreLock } from "./procurement-common";

/**
 * Daily sales without a POS (spec P0-03): the owner types what sold on a day. The row goes into
 * daily_sales (source MANUAL) for forecasting; with deductStock it also writes SALE movements so the
 * stock goes down, in the same transaction (all or nothing). An existing MANUAL day is never
 * overwritten. Zero is a real value ("sold none"), distinct from "not recorded".
 */
const MAX_DAYS_BACK = 60;

export type DailySalesResult = { date: string; recorded: number; movements: number; batchId: string };

export function storeToday(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
}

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
    const ids = input.lines.map((l) => l.productId);
    const products = await tx.product.findMany({ where: { storeId: access.storeId, id: { in: ids } }, select: { id: true, name: true } });
    if (products.length !== ids.length) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "lines.productId", message: "Unknown product" }]);
    const names = new Map(products.map((p) => [p.id, p.name]));

    const existing = await tx.dailySale.findMany({ where: { storeId: access.storeId, date: day, source: "MANUAL", productId: { in: ids } }, select: { productId: true } });
    if (existing.length) {
      throw new AppError("DAILY_SALE_EXISTS", "Sales for this day were already recorded", { products: existing.map((e) => names.get(e.productId)) });
    }
    await tx.dailySale.createMany({
      data: input.lines.map((l) => ({
        storeId: access.storeId,
        productId: l.productId,
        date: day,
        qty: l.qty,
        source: "MANUAL" as const,
        provenance: `manual:${batchId}`,
        actorId: access.userId,
      })),
    });
    let movements = 0;
    if (input.deductStock) {
      const reason = (await storeI18n(access.storeId, tx)).t("reason.dailySales", { date: input.date });
      for (const [i, l] of input.lines.entries()) {
        if (l.qty === 0) continue;
        try {
          await applyMovement(tx, {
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
        } catch (err) {
          if ((err as { code?: string }).code === "INSUFFICIENT_STOCK") {
            throw new AppError("INSUFFICIENT_STOCK", "Not enough stock", { product: names.get(l.productId), productId: l.productId });
          }
          throw err;
        }
        movements++;
      }
    }
    const result = { date: input.date, recorded: input.lines.length, movements, batchId };
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "sales.record", resource: "daily_sales", resourceId: batchId, after: result, requestId });
    return result;
  }).catch((err: unknown) => {
    if (isUniqueViolation(err)) throw new AppError("DAILY_SALE_EXISTS", "Sales for this day were already recorded", {});
    throw err;
  });
}
