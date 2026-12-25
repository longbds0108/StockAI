import { AppError, INCOTERMS, isCountryCode, isCurrencyCode, isUiLanguage } from "@stockai/shared";
import { isUniqueViolation } from "@stockai/db";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { requireProductIds, requireSupplierRow, type Tx } from "./procurement-common";
import { computeTrust, type TrustResult } from "../procurement/trust";
import { OPEN_ORDER_STATUSES } from "../procurement/state";
import { amountOut, currencyFromInput, hasVndKey, qtyFromInput, requireAmount } from "../procurement/money";

/** Suppliers need no StockAI account: a supplier is a contact record of the store (spec B1). */

export type SupplierInput = {
  name: string;
  phone?: string | null;
  zalo?: string | null;
  email?: string | null;
  preferredChannel?: "PHONE" | "ZALO" | "EMAIL";
  /** cross-border details (ADR-005); null = unknown */
  country?: string | null;
  currency?: string | null;
  language?: string | null;
  incoterm?: string | null;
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

export const CONTACT_CHANNELS = ["PHONE", "ZALO", "EMAIL"] as const;

/** Checks the optional codes; blank text means unknown. Only the keys present in the input are returned. */
function crossBorder(input: Partial<SupplierInput>) {
  const out: { email?: string | null; country?: string | null; currency?: string | null; language?: string | null; incoterm?: string | null } = {};
  const code = (key: "email" | "country" | "currency" | "language" | "incoterm", ok: (v: string) => boolean) => {
    if (input[key] === undefined) return;
    const v = clean(input[key], 254);
    if (v !== null && !ok(v)) throw new AppError("VALIDATION_FAILED", `${key} is not valid`, [{ path: key, message: "Invalid" }]);
    out[key] = v;
  };
  code("email", (v) => /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(v));
  code("country", isCountryCode);
  code("currency", isCurrencyCode);
  code("language", isUiLanguage);
  code("incoterm", (v) => (INCOTERMS as readonly string[]).includes(v));
  if (input.preferredChannel !== undefined && !CONTACT_CHANNELS.includes(input.preferredChannel)) {
    throw new AppError("VALIDATION_FAILED", "preferredChannel is not valid", [{ path: "preferredChannel", message: "Invalid" }]);
  }
  return out;
}

function requireSupplierWriter(access: StoreAccess) {
  if (!hasPermission(access, "supplier.manage")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
}

export function supplierDto(s: {
  id: string;
  name: string;
  phone: string | null;
  zalo: string | null;
  email: string | null;
  preferredChannel: string;
  country: string | null;
  currency: string | null;
  language: string | null;
  incoterm: string | null;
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
    email: s.email,
    preferredChannel: s.preferredChannel,
    country: s.country,
    currency: s.currency,
    language: s.language,
    incoterm: s.incoterm,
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
  const extra = crossBorder(input);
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
          ...extra,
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
  const extra = crossBorder(input);
  try {
    return await getDb().$transaction(async (tx) => {
      const before = await requireSupplierRow(tx, access.storeId, supplierId);
      const data: Record<string, unknown> = { version: { increment: 1 }, ...extra };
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
  input: { productId: string; currency?: unknown; unitPriceMinor?: unknown; unitPriceVnd?: unknown; moqUnits?: unknown; leadDays: unknown; active?: boolean },
  requestId?: string,
) {
  requireSupplierWriter(access);
  if (!isUuid(input.productId)) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "productId", message: "Unknown product" }]);
  const moqUnits = input.moqUnits === undefined ? 1 : qtyFromInput(input.moqUnits, "moqUnits");
  const leadDays = qtyFromInput(input.leadDays, "leadDays", false);
  if (leadDays > 120) throw new AppError("VALIDATION_FAILED", "Lead time is too long", [{ path: "leadDays", message: "At most 120 days" }]);
  return getDb().$transaction(async (tx) => {
    const supplier = await requireSupplierRow(tx, access.storeId, supplierId);
    const store = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { currency: true } });
    const currency = currencyFromInput(input.currency, hasVndKey(input, "unitPrice"), supplier.currency ?? store.currency);
    const unitPriceMinor = requireAmount(input, "unitPrice", currency);
    await requireProductIds(tx, access.storeId, [input.productId]);
    const row = await tx.supplierProduct.upsert({
      where: { supplierId_productId: { supplierId, productId: input.productId } },
      create: { storeId: access.storeId, supplierId, productId: input.productId, unitPriceMinor, currency, moqUnits, leadDays, active: input.active ?? true },
      update: { unitPriceMinor, currency, moqUnits, leadDays, active: input.active ?? true, version: { increment: 1 } },
    });
    await tx.supplierPriceHistory.create({
      data: { storeId: access.storeId, supplierId, productId: input.productId, unitPriceMinor, currency, moqUnits, leadDays, source: "CATALOG", actorId: access.userId },
    });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "supplier.catalog_price",
      resource: "supplier_product",
      resourceId: row.id,
      after: { supplierId, productId: input.productId, currency, ...amountOut("unitPrice", unitPriceMinor, currency), moqUnits, leadDays },
      requestId,
    });
    return catalogDto(row);
  });
}

export function catalogDto(r: { id: string; productId: string; supplierId: string; unitPriceMinor: bigint; currency: string; moqUnits: number; leadDays: number; active: boolean; version: number; updatedAt: Date }) {
  return {
    id: r.id,
    productId: r.productId,
    supplierId: r.supplierId,
    currency: r.currency,
    ...amountOut("unitPrice", r.unitPriceMinor, r.currency),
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
    currency: r.currency,
    ...amountOut("unitPrice", r.unitPriceMinor, r.currency),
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
      select: { id: true, status: true, expiresAt: true, confirmedAt: true, currency: true, shippingFeeMinor: true, version: true, createdAt: true, _count: { select: { lines: true } } },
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
      currency: q.currency,
      ...amountOut("shippingFee", q.shippingFeeMinor, q.currency),
      lineCount: q._count.lines,
      version: q.version,
      createdAt: q.createdAt.toISOString(),
    })),
    trust,
  };
}

