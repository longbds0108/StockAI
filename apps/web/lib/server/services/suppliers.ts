import { AppError } from "@stockai/shared";
import { isUniqueViolation } from "@stockai/db";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { requireProductIds, requireSupplierRow, type Tx } from "./procurement-common";
import { computeTrust, type TrustResult } from "../procurement/trust";
import { OPEN_ORDER_STATUSES } from "../procurement/state";
import { vndFromInput, qtyFromInput } from "../procurement/money";

/** Suppliers need no StockAI account: a supplier is a contact record of the store (spec B1). */

export type SupplierInput = {
  name: string;
  phone?: string | null;
  zalo?: string | null;
  preferredChannel?: "PHONE" | "ZALO";
  deliveryTerms?: string | null;
  notes?: string | null;
  trusted?: boolean;
  status?: "ACTIVE" | "INACTIVE";
};

const clean = (v: string | null | undefined, max: number) => {
  if (v === undefined || v === null) return null;
  const t = v.trim();
  return t === "" ? null : t.slice(0, max);
};

function requireSupplierWriter(access: StoreAccess) {
  if (!hasPermission(access, "supplier.manage")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
}

export function supplierDto(s: {
  id: string;
  name: string;
  phone: string | null;
  zalo: string | null;
  preferredChannel: string;
  deliveryTerms: string | null;
  notes: string | null;
  status: string;
  trusted: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: s.id,
    name: s.name,
    phone: s.phone,
    zalo: s.zalo,
    preferredChannel: s.preferredChannel,
    deliveryTerms: s.deliveryTerms,
    notes: s.notes,
    status: s.status,
    trusted: s.trusted,
    version: s.version,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export async function createSupplier(access: StoreAccess, input: SupplierInput, requestId?: string) {
  requireSupplierWriter(access);
  const name = clean(input.name, 120);
  if (!name) throw new AppError("VALIDATION_FAILED", "Supplier name is required", [{ path: "name", message: "Required" }]);
  try {
    return await getDb().$transaction(async (tx) => {
      const row = await tx.supplier.create({
        data: {
          storeId: access.storeId,
          name,
          phone: clean(input.phone, 30),
          zalo: clean(input.zalo, 30),
          preferredChannel: input.preferredChannel ?? "PHONE",
          deliveryTerms: clean(input.deliveryTerms, 300),
          notes: clean(input.notes, 500),
          trusted: input.trusted ?? false,
          status: input.status ?? "ACTIVE",
        },
      });
      const dto = supplierDto(row);
      await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "supplier.create", resource: "supplier", resourceId: row.id, after: dto, requestId });
      return dto;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("SUPPLIER_NAME_TAKEN", "A supplier with this name already exists");
    throw err;
  }
}

export async function updateSupplier(access: StoreAccess, supplierId: string, input: Partial<SupplierInput>, expectedVersion: number, requestId?: string) {
  requireSupplierWriter(access);
  if (!isUuid(supplierId)) throw new AppError("NOT_FOUND", "Supplier not found");
  try {
    return await getDb().$transaction(async (tx) => {
      const before = await requireSupplierRow(tx, access.storeId, supplierId);
      const data: Record<string, unknown> = { version: { increment: 1 } };
      if (input.name !== undefined) data.name = clean(input.name, 120) ?? before.name;
      if (input.phone !== undefined) data.phone = clean(input.phone, 30);
      if (input.zalo !== undefined) data.zalo = clean(input.zalo, 30);
      if (input.preferredChannel !== undefined) data.preferredChannel = input.preferredChannel;
      if (input.deliveryTerms !== undefined) data.deliveryTerms = clean(input.deliveryTerms, 300);
      if (input.notes !== undefined) data.notes = clean(input.notes, 500);
      if (input.trusted !== undefined) data.trusted = input.trusted;
      if (input.status !== undefined) data.status = input.status;
      const res = await tx.supplier.updateMany({ where: { id: supplierId, storeId: access.storeId, version: expectedVersion }, data });
      if (res.count !== 1) throw new AppError("VERSION_CONFLICT", "The supplier was changed by someone else. Reload and try again.");
      const after = await tx.supplier.findFirstOrThrow({ where: { id: supplierId, storeId: access.storeId } });
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "supplier.update",
        resource: "supplier",
        resourceId: supplierId,
        before: supplierDto(before),
        after: supplierDto(after),
        requestId,
      });
      return supplierDto(after);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("SUPPLIER_NAME_TAKEN", "A supplier with this name already exists");
    throw err;
  }
}

export async function listSuppliers(access: StoreAccess, opts: { q?: string; status?: "ACTIVE" | "INACTIVE" } = {}) {
  const db = getDb();
  const q = opts.q?.trim();
  const rows = await db.supplier.findMany({
    where: {
      storeId: access.storeId,
      ...(opts.status ? { status: opts.status } : {}),
      ...(q ? { name: { contains: q, mode: "insensitive" } } : {}),
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 100,
  });
  const openCounts = await db.purchaseOrder.groupBy({
    by: ["supplierId"],
    where: { storeId: access.storeId, status: { in: [...OPEN_ORDER_STATUSES] } },
    _count: { _all: true },
  });
  const open = new Map(openCounts.map((r) => [r.supplierId, r._count._all]));
  return rows.map((s) => ({ ...supplierDto(s), openOrders: open.get(s.id) ?? 0 }));
}

/* ---------------- catalog: purchase price and price history (B1) ---------------- */

export async function upsertCatalogPrice(
  access: StoreAccess,
  supplierId: string,
  input: { productId: string; unitPriceVnd: unknown; moqUnits?: unknown; leadDays: unknown; active?: boolean },
  requestId?: string,
) {
  requireSupplierWriter(access);
  if (!isUuid(input.productId)) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "productId", message: "Unknown product" }]);
  const unitPriceVnd = vndFromInput(input.unitPriceVnd, "unitPriceVnd");
  const moqUnits = input.moqUnits === undefined ? 1 : qtyFromInput(input.moqUnits, "moqUnits");
  const leadDays = qtyFromInput(input.leadDays, "leadDays", false);
  if (leadDays > 120) throw new AppError("VALIDATION_FAILED", "Lead time is too long", [{ path: "leadDays", message: "At most 120 days" }]);
  return getDb().$transaction(async (tx) => {
    await requireSupplierRow(tx, access.storeId, supplierId);
    await requireProductIds(tx, access.storeId, [input.productId]);
    const row = await tx.supplierProduct.upsert({
      where: { supplierId_productId: { supplierId, productId: input.productId } },
      create: { storeId: access.storeId, supplierId, productId: input.productId, unitPriceVnd, moqUnits, leadDays, active: input.active ?? true },
      update: { unitPriceVnd, moqUnits, leadDays, active: input.active ?? true, version: { increment: 1 } },
    });
    await tx.supplierPriceHistory.create({
      data: { storeId: access.storeId, supplierId, productId: input.productId, unitPriceVnd, moqUnits, leadDays, source: "CATALOG", actorId: access.userId },
    });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "supplier.catalog_price",
      resource: "supplier_product",
      resourceId: row.id,
      after: { supplierId, productId: input.productId, unitPriceVnd: unitPriceVnd.toString(), moqUnits, leadDays },
      requestId,
    });
    return catalogDto(row);
  });
}

export function catalogDto(r: { id: string; productId: string; supplierId: string; unitPriceVnd: bigint; moqUnits: number; leadDays: number; active: boolean; version: number; updatedAt: Date }) {
  return {
    id: r.id,
    productId: r.productId,
    supplierId: r.supplierId,
    unitPriceVnd: r.unitPriceVnd.toString(),
    moqUnits: r.moqUnits,
    leadDays: r.leadDays,
    active: r.active,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listCatalog(access: StoreAccess, supplierId: string) {
  if (!isUuid(supplierId)) throw new AppError("NOT_FOUND", "Supplier not found");
  const db = getDb();
  const supplier = await db.supplier.findFirst({ where: { id: supplierId, storeId: access.storeId }, select: { id: true } });
  if (!supplier) throw new AppError("NOT_FOUND", "Supplier not found");
  const rows = await db.supplierProduct.findMany({
    where: { supplierId, storeId: access.storeId },
    include: { product: { select: { name: true, sku: true, baseUnit: true } } },
    orderBy: { product: { name: "asc" } },
  });
  return rows.map((r) => ({ ...catalogDto(r), productName: r.product.name, sku: r.product.sku, baseUnit: r.product.baseUnit }));
}

export async function listPriceHistory(access: StoreAccess, supplierId: string, productId?: string) {
  if (!isUuid(supplierId)) throw new AppError("NOT_FOUND", "Supplier not found");
  const rows = await getDb().supplierPriceHistory.findMany({
    where: { storeId: access.storeId, supplierId, ...(productId && isUuid(productId) ? { productId } : {}) },
    orderBy: { changedAt: "desc" },
    take: 100,
  });
  return rows.map((r) => ({
    id: r.id,
    productId: r.productId,
    unitPriceVnd: r.unitPriceVnd.toString(),
    moqUnits: r.moqUnits,
    leadDays: r.leadDays,
    source: r.source,
    quoteId: r.quoteId,
    changedAt: r.changedAt.toISOString(),
  }));
}

/* ---------------- trust score (B7) ---------------- */

/** Loads the evidence for one supplier and applies the published formula. */
export async function supplierTrust(tx: Tx | ReturnType<typeof getDb>, storeId: string, supplierId: string): Promise<TrustResult> {
  const orders = await tx.purchaseOrder.findMany({
    where: { storeId, supplierId },
    select: {
      status: true,
      supplierConfirmedAt: true,
      expectedDeliveryDate: true,
      disputed: true,
      lines: { select: { qtyOrdered: true, qtyReceived: true, qtyShort: true } },
      receipts: { select: { receivedAt: true }, orderBy: { receivedAt: "asc" }, take: 1 },
    },
  });
  const disputes = await tx.dispute.count({ where: { storeId, order: { supplierId } } });
  let verified = 0;
  let onTime = 0;
  let fullQty = 0;
  let confirmed = 0;
  let completed = 0;
  let canceledAfterConfirm = 0;
  for (const o of orders) {
    const full = o.lines.every((l) => l.qtyReceived === l.qtyOrdered && l.qtyShort === 0);
    if (o.supplierConfirmedAt) confirmed += 1;
    if (o.status === "CANCELED" && o.supplierConfirmedAt) canceledAfterConfirm += 1;
    if ((o.status === "RECEIVED" || o.status === "CLOSED") && o.receipts.length > 0) {
      verified += 1;
      const firstReceipt = o.receipts[0]!.receivedAt.toISOString().slice(0, 10);
      if (firstReceipt <= o.expectedDeliveryDate.toISOString().slice(0, 10)) onTime += 1;
      if (full) fullQty += 1;
    }
    if (o.supplierConfirmedAt && (o.status === "RECEIVED" || o.status === "CLOSED") && full) completed += 1;
  }
  return computeTrust({ verified, onTime, fullQty, confirmed, completed, canceledAfterConfirm, complaints: disputes });
}

export async function getSupplier(access: StoreAccess, supplierId: string) {
  if (!isUuid(supplierId)) throw new AppError("NOT_FOUND", "Supplier not found");
  const db = getDb();
  const s = await db.supplier.findFirst({ where: { id: supplierId, storeId: access.storeId } });
  if (!s) throw new AppError("NOT_FOUND", "Supplier not found");
  const [catalog, quotes, trust] = await Promise.all([
    listCatalog(access, supplierId),
    db.quote.findMany({
      where: { storeId: access.storeId, supplierId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, status: true, expiresAt: true, confirmedAt: true, shippingFeeVnd: true, version: true, createdAt: true, _count: { select: { lines: true } } },
    }),
    supplierTrust(db, access.storeId, supplierId),
  ]);
  const now = Date.now();
  return {
    supplier: supplierDto(s),
    catalog,
    quotes: quotes.map((q) => ({
      id: q.id,
      status: q.status,
      expired: q.expiresAt.getTime() <= now,
      expiresAt: q.expiresAt.toISOString(),
      confirmedAt: q.confirmedAt?.toISOString() ?? null,
      shippingFeeVnd: q.shippingFeeVnd.toString(),
      lineCount: q._count.lines,
      version: q.version,
      createdAt: q.createdAt.toISOString(),
    })),
    trust,
  };
}

