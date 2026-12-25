import { AppError, toMinor } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { withStoreLock, requireProductIds, requireSupplierRow, type Tx } from "./procurement-common";
import { loadRates, snapshotRates } from "../fx/engine";
import { amountOut, currencyFromInput, hasVndKey, qtyFromInput, readAmount, requireAmount } from "../procurement/money";
import { supplierTrust } from "./suppliers";
import { readerI18n } from "../text";

/** Amounts: `unitPriceMinor` in the quote's currency, or `unitPriceVnd` for a VND quote. */
export type QuoteLineInput = { productId: string; unitPriceMinor?: unknown; unitPriceVnd?: unknown; moqUnits?: unknown; leadDays: unknown };
export type QuoteInput = {
  supplierId: string;
  expiresAt: string;
  /** default: the supplier's usual currency, then the store's */
  currency?: unknown;
  shippingFeeMinor?: unknown;
  shippingFeeVnd?: unknown;
  deliveryTerms?: string | null;
  note?: string | null;
  lines: QuoteLineInput[];
};

const MAX_LINES = 200;

/** Parses and checks quote lines; no database access. */
export function parseQuoteLines(lines: QuoteLineInput[], currency: string) {
  if (!Array.isArray(lines) || lines.length === 0) throw new AppError("VALIDATION_FAILED", "A quote needs at least one line", [{ path: "lines", message: "Required" }]);
  if (lines.length > MAX_LINES) throw new AppError("VALIDATION_FAILED", "Too many lines", [{ path: "lines", message: `At most ${MAX_LINES}` }]);
  const seen = new Set<string>();
  return lines.map((l, i) => {
    if (!isUuid(l.productId)) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: `lines.${i}.productId`, message: "Unknown product" }]);
    if (seen.has(l.productId)) throw new AppError("VALIDATION_FAILED", "A product appears twice", [{ path: `lines.${i}.productId`, message: "Duplicate" }]);
    seen.add(l.productId);
    const leadDays = qtyFromInput(l.leadDays, `lines.${i}.leadDays`, false);
    if (leadDays > 120) throw new AppError("VALIDATION_FAILED", "Lead time is too long", [{ path: `lines.${i}.leadDays`, message: "At most 120 days" }]);
    return {
      productId: l.productId,
      unitPriceMinor: requireAmount(l, "unitPrice", currency, `lines.${i}.`),
      moqUnits: l.moqUnits === undefined ? 1 : qtyFromInput(l.moqUnits, `lines.${i}.moqUnits`),
      leadDays,
    };
  });
}

function parseExpiry(value: string, now = new Date()): Date {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new AppError("VALIDATION_FAILED", "Expiry date is invalid", [{ path: "expiresAt", message: "Invalid date" }]);
  if (d.getTime() <= now.getTime()) throw new AppError("VALIDATION_FAILED", "Expiry must be in the future", [{ path: "expiresAt", message: "Must be in the future" }]);
  if (d.getTime() > now.getTime() + 180 * 86_400_000) throw new AppError("VALIDATION_FAILED", "Expiry is too far away", [{ path: "expiresAt", message: "At most 180 days" }]);
  return d;
}

export async function createQuote(access: StoreAccess, input: QuoteInput, requestId?: string) {
  if (!hasPermission(access, "quote.create")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const expiresAt = parseExpiry(input.expiresAt);
  return getDb().$transaction(async (tx) => {
    const supplier = await requireSupplierRow(tx, access.storeId, input.supplierId);
    if (supplier.status !== "ACTIVE") throw new AppError("VALIDATION_FAILED", "The supplier is inactive", [{ path: "supplierId", message: "Inactive" }]);
    const store = await tx.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { currency: true } });
    const usesVnd = hasVndKey(input, "shippingFee") || (Array.isArray(input.lines) && input.lines.some((l) => hasVndKey(l, "unitPrice")));
    const currency = currencyFromInput(input.currency, usesVnd, supplier.currency ?? store.currency);
    const lines = parseQuoteLines(input.lines, currency);
    const shippingFeeMinor = readAmount(input, "shippingFee", currency) ?? 0n;
    await requireProductIds(tx, access.storeId, lines.map((l) => l.productId));
    const quote = await tx.quote.create({
      data: {
        storeId: access.storeId,
        supplierId: supplier.id,
        status: "DRAFT",
        expiresAt,
        currency,
        shippingFeeMinor,
        deliveryTerms: input.deliveryTerms?.trim().slice(0, 300) || null,
        note: input.note?.trim().slice(0, 500) || null,
        createdBy: access.userId,
        // storeId comes from the composite relation (quoteId, storeId); Prisma rejects it inside a nested create
        lines: { create: lines.map((l) => ({ ...l })) },
      },
    });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "quote.create", resource: "quote", resourceId: quote.id, after: { supplierId: supplier.id, currency, lines: lines.length }, requestId });
    return { id: quote.id, status: quote.status, currency };
  });
}

/**
 * Confirms a draft quote. A confirmed quote becomes the price basis for orders. A newer confirmed quote from the
 * same supplier supersedes older confirmed quotes that price the same products (so an open order priced on the
 * old quote cannot be approved silently). The catalog and its price history follow the confirmed quote.
 */
export async function confirmQuote(access: StoreAccess, quoteId: string, expectedVersion: number, requestId?: string) {
  if (!hasPermission(access, "quote.confirm")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (!isUuid(quoteId)) throw new AppError("NOT_FOUND", "Quote not found");
  return withStoreLock(access.storeId, async (tx) => {
    const q = await tx.quote.findFirst({ where: { id: quoteId, storeId: access.storeId }, include: { lines: true } });
    if (!q) throw new AppError("NOT_FOUND", "Quote not found");
    if (q.version !== expectedVersion) throw new AppError("VERSION_CONFLICT", "The quote was changed. Reload and try again.");
    if (q.status !== "DRAFT") throw new AppError("INVALID_TRANSITION", "Only a draft quote can be confirmed", { status: q.status });
    if (q.expiresAt.getTime() <= Date.now()) throw new AppError("QUOTE_EXPIRED", "The quote has expired");
    if (q.lines.length === 0) throw new AppError("VALIDATION_FAILED", "A quote needs at least one line");
    const productIds = q.lines.map((l) => l.productId);
    const older = await tx.quote.findMany({
      where: { storeId: access.storeId, supplierId: q.supplierId, status: "CONFIRMED", id: { not: q.id }, lines: { some: { productId: { in: productIds } } } },
      select: { id: true },
    });
    if (older.length > 0) {
      await tx.quote.updateMany({ where: { id: { in: older.map((o) => o.id) } }, data: { status: "SUPERSEDED", version: { increment: 1 } } });
    }
    const now = new Date();
    await tx.quote.update({
      where: { id: q.id },
      data: { status: "CONFIRMED", confirmedBy: access.userId, confirmedAt: now, version: { increment: 1 } },
    });
    for (const l of q.lines) {
      await tx.supplierProduct.upsert({
        where: { supplierId_productId: { supplierId: q.supplierId, productId: l.productId } },
        create: { storeId: access.storeId, supplierId: q.supplierId, productId: l.productId, unitPriceMinor: l.unitPriceMinor, currency: q.currency, moqUnits: l.moqUnits, leadDays: l.leadDays, active: true },
        update: { unitPriceMinor: l.unitPriceMinor, currency: q.currency, moqUnits: l.moqUnits, leadDays: l.leadDays, version: { increment: 1 } },
      });
      await tx.supplierPriceHistory.create({
        data: { storeId: access.storeId, supplierId: q.supplierId, productId: l.productId, unitPriceMinor: l.unitPriceMinor, currency: q.currency, moqUnits: l.moqUnits, leadDays: l.leadDays, source: "QUOTE", quoteId: q.id, actorId: access.userId },
      });
    }
    // one unit of each line has no total; the snapshot keeps the rate, applied to one major unit of the currency
    await snapshotRates(tx, access.storeId, { type: "QUOTE", id: q.id, revision: 1, event: "CONFIRMED" }, { minor: toMinor("1", q.currency), currency: q.currency });
    await recordAudit(tx, {
      storeId: access.storeId,
      actorId: access.userId,
      action: "quote.confirm",
      resource: "quote",
      resourceId: q.id,
      after: { supplierId: q.supplierId, currency: q.currency, supersededQuoteIds: older.map((o) => o.id), lines: q.lines.length },
      requestId,
    });
    return { id: q.id, status: "CONFIRMED" as const, supersededQuoteIds: older.map((o) => o.id) };
  });
}

export async function getQuote(access: StoreAccess, quoteId: string) {
  if (!isUuid(quoteId)) throw new AppError("NOT_FOUND", "Quote not found");
  const db = getDb();
  const q = await db.quote.findFirst({
    where: { id: quoteId, storeId: access.storeId },
    include: { lines: { include: { product: { select: { name: true, sku: true, baseUnit: true } } }, orderBy: { id: "asc" } }, supplier: { select: { name: true } } },
  });
  if (!q) throw new AppError("NOT_FOUND", "Quote not found");
  return quoteDto(q, q.supplier.name);
}

export function quoteDto(
  q: {
    id: string;
    supplierId: string;
    status: string;
    expiresAt: Date;
    currency: string;
    shippingFeeMinor: bigint;
    deliveryTerms: string | null;
    note: string | null;
    confirmedAt: Date | null;
    version: number;
    createdAt: Date;
    lines: { id: string; productId: string; unitPriceMinor: bigint; moqUnits: number; leadDays: number; product?: { name: string; sku: string; baseUnit: string } }[];
  },
  supplierName?: string,
) {
  const now = Date.now();
  return {
    id: q.id,
    supplierId: q.supplierId,
    supplierName: supplierName ?? null,
    status: q.status,
    expired: q.expiresAt.getTime() <= now,
    expiresAt: q.expiresAt.toISOString(),
    currency: q.currency,
    ...amountOut("shippingFee", q.shippingFeeMinor, q.currency),
    deliveryTerms: q.deliveryTerms,
    note: q.note,
    confirmedAt: q.confirmedAt?.toISOString() ?? null,
    version: q.version,
    createdAt: q.createdAt.toISOString(),
    lines: q.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.product?.name ?? null,
      sku: l.product?.sku ?? null,
      baseUnit: l.product?.baseUnit ?? null,
      ...amountOut("unitPrice", l.unitPriceMinor, q.currency),
      moqUnits: l.moqUnits,
      leadDays: l.leadDays,
    })),
  };
}

export async function listQuotes(access: StoreAccess, opts: { supplierId?: string; status?: string } = {}) {
  const rows = await getDb().quote.findMany({
    where: {
      storeId: access.storeId,
      ...(opts.supplierId && isUuid(opts.supplierId) ? { supplierId: opts.supplierId } : {}),
      ...(opts.status ? { status: opts.status as "DRAFT" | "CONFIRMED" | "SUPERSEDED" } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { supplier: { select: { name: true } }, lines: { select: { id: true, productId: true, unitPriceMinor: true, moqUnits: true, leadDays: true } } },
  });
  return rows.map((q) => ({ ...quoteDto(q, q.supplier.name), lineCount: q.lines.length }));
}

/**
 * Compares confirmed, unexpired quotes for the given products (B2). Landed total = quantity × unit price +
 * the quote's shipping fee (single-product basis). Below-MOQ offers are listed but not eligible. Ranking: eligible
 * first, then landed total, then lead time, then supplier name. Trust is shown but not used for ranking yet.
 *
 * Quotes in one currency are compared exactly. Quotes in several currencies are ranked by an estimate in the store's
 * currency and marked ESTIMATED; without a usable rate they are NOT_COMPARABLE and nothing is called best. The
 * original amounts are always returned unchanged.
 */
export async function compareQuotes(access: StoreAccess, productIds: string[], qty: number) {
  if (productIds.length === 0 || productIds.length > 50) throw new AppError("VALIDATION_FAILED", "Choose 1 to 50 products", [{ path: "productIds", message: "1 to 50 products" }]);
  for (const id of productIds) if (!isUuid(id)) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "productIds", message: "Unknown product" }]);
  const quantity = qtyFromInput(qty, "qty");
  const db = getDb();
  const { t } = await readerI18n(access.storeId);
  const products = await db.product.findMany({ where: { storeId: access.storeId, id: { in: productIds } }, select: { id: true, name: true, sku: true, baseUnit: true } });
  const now = new Date();
  const store = await db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { currency: true } });
  const lines = await db.quoteLine.findMany({
    where: {
      storeId: access.storeId,
      productId: { in: productIds },
      quote: { status: "CONFIRMED", expiresAt: { gt: now }, supplier: { status: "ACTIVE" } },
    },
    include: { quote: { select: { id: true, currency: true, shippingFeeMinor: true, expiresAt: true, supplier: { select: { id: true, name: true } } } } },
  });
  const mixed = products.some((p) => new Set(lines.filter((l) => l.productId === p.id).map((l) => l.quote.currency)).size > 1);
  const rates = mixed ? await loadRates() : null;
  const trustCache = new Map<string, Awaited<ReturnType<typeof supplierTrust>>>();
  const trustOf = async (supplierId: string) => {
    if (!trustCache.has(supplierId)) trustCache.set(supplierId, await supplierTrust(db, access.storeId, supplierId));
    return trustCache.get(supplierId)!;
  };
  const result = [];
  for (const p of products) {
    const candidates = lines.filter((l) => l.productId === p.id);
    const oneCurrency = new Set(candidates.map((l) => l.quote.currency)).size <= 1;
    const rows = [];
    for (const l of candidates) {
      const currency = l.quote.currency;
      const landed = l.unitPriceMinor * BigInt(quantity) + l.quote.shippingFeeMinor;
      const fx = oneCurrency || currency === store.currency ? null : (rates?.convert(landed, currency, store.currency) ?? null);
      const eligible = quantity >= l.moqUnits;
      rows.push({
        supplierId: l.quote.supplier.id,
        supplierName: l.quote.supplier.name,
        quoteId: l.quote.id,
        quoteLineId: l.id,
        currency,
        ...amountOut("unitPrice", l.unitPriceMinor, currency),
        moqUnits: l.moqUnits,
        leadDays: l.leadDays,
        ...amountOut("shippingFee", l.quote.shippingFeeMinor, currency),
        ...amountOut("landedTotal", landed, currency),
        /** what the ranking uses: the exact total, or an estimate in the store's currency; null = no usable rate */
        comparableMinor: oneCurrency || currency === store.currency ? landed.toString() : (fx?.toMinor.toString() ?? null),
        estimate: fx ? { currency: store.currency, minor: fx.toMinor.toString(), rate: fx.rate, asOf: fx.asOf.toISOString(), provider: fx.provider, stale: fx.stale, assumesPeg: fx.assumesPeg, synthetic: fx.synthetic } : null,
        eligible,
        reason: eligible ? t("orders.minimumQuantityReached") : t("orders.belowMinimum", { moq: l.moqUnits }),
        expiresAt: l.quote.expiresAt.toISOString(),
      });
    }
    const comparable = rows.every((r) => r.comparableMinor !== null);
    rows.sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      // without rates only offers in the same currency are ordered by price
      if (!comparable && a.currency !== b.currency) return a.currency < b.currency ? -1 : 1;
      const la = BigInt(comparable ? a.comparableMinor! : a.landedTotalMinor);
      const lb = BigInt(comparable ? b.comparableMinor! : b.landedTotalMinor);
      if (la !== lb) return la < lb ? -1 : 1;
      if (a.leadDays !== b.leadDays) return a.leadDays - b.leadDays;
      return a.supplierName.localeCompare(b.supplierName, "vi");
    });
    const withRank = [];
    for (const [i, r] of rows.entries()) {
      const trust = await trustOf(r.supplierId);
      withRank.push({ ...r, rank: i + 1, supplierTrust: { state: trust.state, score: trust.score, transactionCount: trust.transactionCount } });
    }
    result.push({
      productId: p.id,
      productName: p.name,
      sku: p.sku,
      baseUnit: p.baseUnit,
      qty: quantity,
      comparison: oneCurrency ? ("EXACT" as const) : comparable ? ("ESTIMATED" as const) : ("NOT_COMPARABLE" as const),
      best: comparable ? (withRank.find((r) => r.eligible)?.quoteLineId ?? null) : null,
      candidates: withRank,
    });
  }
  return result;
}

export type { Tx };
