import { AppError } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";

/** More rows than this in one table would not fit in one answer; the file then says which tables were cut. */
const MAX_ROWS = 50_000;

/**
 * Everything the store entered or confirmed, as one JSON file for its owner (specification 5.1, data privacy). Left out:
 * files (each is downloaded on its page), text the reader could not confirm, link secrets, and members' sign-in data.
 */
export async function exportStore(access: StoreAccess, requestId?: string) {
  if (!hasPermission(access, "members.manage")) throw new AppError("FORBIDDEN", "Only the owner can export the store's data");
  const db = getDb();
  const where = { storeId: access.storeId };
  const take = MAX_ROWS;
  // one after the other: an export may be slow, but must not take all database connections
  const tables: Record<string, unknown[]> = {
    products: await db.product.findMany({ where, take }),
    stock: await db.inventoryBalance.findMany({ where, take }),
    stockMovements: await db.inventoryMovement.findMany({ where, take, orderBy: { createdAt: "desc" } }),
    stockCounts: await db.inventoryCount.findMany({ where, take, orderBy: { countedAt: "desc" } }),
    dailySales: await db.dailySale.findMany({ where, take, orderBy: { date: "desc" } }),
    saleAmounts: await db.saleAmount.findMany({ where, take }),
    costs: await db.inventoryCostEntry.findMany({ where, take }),
    documents: await db.document.findMany({ where, take, select: { id: true, fileName: true, source: true, status: true, createdAt: true } }),
    confirmedInvoices: (await db.extractionDraft.findMany({ where: { ...where, status: "CONFIRMED" }, take, select: { documentId: true, validatedJson: true, reviewedAt: true } })),
    suppliers: await db.supplier.findMany({ where, take }),
    supplierPrices: await db.supplierPriceHistory.findMany({ where, take }),
    quotes: await db.quote.findMany({ where, take, include: { lines: true } }),
    orders: await db.purchaseOrder.findMany({ where, take, include: { lines: true, events: true } }),
    receipts: await db.receipt.findMany({ where, take, include: { lines: true } }),
    payments: await db.orderPaymentEntry.findMany({ where, take }),
    disputes: await db.dispute.findMany({ where, take }),
    budget: await db.storeBudget.findMany({ where }),
    vaults: await db.chainVault.findMany({ where }),
    escrows: await db.escrowOrder.findMany({ where, take }),
    chainEvents: await db.chainEvent.findMany({ where, take }),
  };
  const store = await db.store.findUniqueOrThrow({ where: { id: access.storeId } });
  const cut = Object.keys(tables).filter((k) => tables[k]!.length === MAX_ROWS);
  await db.$transaction((tx) => recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "store.export", resource: "store", resourceId: access.storeId, requestId }));
  const file = { format: "stockai-store-export", version: 1, exportedAt: new Date().toISOString(), amounts: "minor units of the currency in the same row (USDC: 6 decimals)", incompleteTables: cut, store, ...tables };
  return new TextEncoder().encode(JSON.stringify(file, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1));
}
