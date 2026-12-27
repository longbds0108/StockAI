import { AppError, DEFAULT_CURRENCY } from "@stockai/shared";
import { QUOTE_TEXT_LIMITS, readQuoteText } from "@stockai/domain";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { withStoreLock, requireProductIds, requireSupplierRow, type Tx } from "./procurement-common";
import { ymdFromNow } from "../procurement/defaults";
import { scoreOffers } from "../procurement/score";
import { amountOut, qtyFromInput, readAmount, requireAmount, usdcOnly } from "../procurement/money";
import { supplierTrust } from "./suppliers";
import { readerI18n } from "../text";

/** Amounts in USDC minor units */
export type QuoteLineInput = { productId: string; unitPriceMinor?: unknown; moqUnits?: unknown; leadDays: unknown };
export type QuoteInput = {
  supplierId: string;
  expiresAt: string;
  currency?: unknown;
  shippingFeeMinor?: unknown;
  deliveryTerms?: string | null;
  note?: string | null;
  lines: QuoteLineInput[];
  /** where the numbers were read from; a person checked them in the form */
  source?: "MANUAL" | "MESSAGE" | "DOCUMENT";
  sourceDocumentId?: string | null;
};

const MAX_LINES = 200;

/** Parses and checks quote lines; no database access. */
export function parseQuoteLines(lines: QuoteLineInput[]) {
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
      unitPriceMinor: requireAmount(l, "unitPrice", `lines.${i}.`),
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

/**
 * Reads a supplier's message, or the recognized text of an uploaded photo, into suggestions for the quote form. Nothing is
 * saved. The reader is deterministic (domain/quote-text) and only knows this store's active products.
 */
export async function readQuoteDraft(access: StoreAccess, input: { text?: unknown; documentId?: unknown }) {
  if (!hasPermission(access, "quote.create")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const db = getDb();
  let lines: string[];
  if (typeof input.documentId === "string") {
    const doc = await openQuoteDocument(db, access.storeId, input.documentId);
    const raw = doc.draft!.rawJson as { lines?: { text?: unknown }[] } | null;
    lines = (raw?.lines ?? []).map((l) => (typeof l.text === "string" ? l.text : ""));
  } else {
    if (typeof input.text !== "string" || !input.text.trim() || input.text.length > QUOTE_TEXT_LIMITS.chars) {
      throw new AppError("VALIDATION_FAILED", "Paste the message", [{ path: "text", message: `1 to ${QUOTE_TEXT_LIMITS.chars} characters` }]);
    }
    lines = input.text.split(/\r?\n/);
  }
  const products = await db.product.findMany({ where: { storeId: access.storeId, active: true }, select: { id: true, sku: true, name: true, barcode: true, baseUnit: true, packSize: true } });
  const i18n = await readerI18n(access.storeId);
  const read = readQuoteText(lines, products, i18n.locale);
  const byId = new Map(products.map((p) => [p.id, p]));
  const { validDays, ...rest } = read;
  const validUntil = read.validUntil ?? (validDays ? ymdFromNow(validDays, i18n.timezone) : null);
  return { ...rest, validUntil, lines: read.lines.map((l) => ({ ...l, productName: byId.get(l.productId)!.name, sku: byId.get(l.productId)!.sku, baseUnit: byId.get(l.productId)!.baseUnit })) };
}

/** A photo that was recognized and is not yet used for anything. */
async function openQuoteDocument(db: Tx | ReturnType<typeof getDb>, storeId: string, documentId: string) {
  if (!isUuid(documentId)) throw new AppError("NOT_FOUND", "Document not found");
  const doc = await db.document.findFirst({ where: { id: documentId, storeId, source: { not: "EVIDENCE" } }, include: { draft: true } });
  if (!doc) throw new AppError("NOT_FOUND", "Document not found");
  if (doc.status !== "NEEDS_REVIEW" || doc.draft?.status !== "DRAFT") throw new AppError("DOCUMENT_STATE", "Document is not open for review");
  return doc;
}

export async function createQuote(access: StoreAccess, input: QuoteInput, requestId?: string) {
  if (!hasPermission(access, "quote.create")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const expiresAt = parseExpiry(input.expiresAt);
  const source = input.source ?? "MANUAL";
  if (!["MANUAL", "MESSAGE", "DOCUMENT"].includes(source) || (source === "DOCUMENT") !== Boolean(input.sourceDocumentId)) {
    throw new AppError("VALIDATION_FAILED", "Unknown source", [{ path: "source", message: "Unknown source" }]);
  }
  return getDb().$transaction(async (tx) => {
    const supplier = await requireSupplierRow(tx, access.storeId, input.supplierId);
    if (supplier.status !== "ACTIVE") throw new AppError("VALIDATION_FAILED", "The supplier is inactive", [{ path: "supplierId", message: "Inactive" }]);
    const currency = usdcOnly(input.currency);
    const lines = parseQuoteLines(input.lines);
    const shippingFeeMinor = readAmount(input, "shippingFee") ?? 0n;
    await requireProductIds(tx, access.storeId, lines.map((l) => l.productId));
    if (input.sourceDocumentId) {
      // the photo is a quote, so it leaves the invoice list and can never add stock
      const doc = await openQuoteDocument(tx, access.storeId, input.sourceDocumentId);
      const n = await tx.document.updateMany({ where: { id: doc.id, storeId: access.storeId, status: "NEEDS_REVIEW" }, data: { status: "DISCARDED", version: { increment: 1 } } });
      if (n.count === 0) throw new AppError("DOCUMENT_STATE", "Document is not open for review");
      await tx.extractionDraft.update({ where: { id: doc.draft!.id }, data: { status: "DISCARDED", reviewedBy: access.userId, reviewedAt: new Date() } });
      await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "document.used_as_quote", resource: "document", resourceId: doc.id, requestId });
    }
    const quote = await tx.quote.create({
      data: {
        storeId: access.storeId,
        source,
        sourceDocumentId: input.sourceDocumentId ?? null,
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
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "quote.create", resource: "quote", resourceId: quote.id, after: { supplierId: supplier.id, currency, source, lines: lines.length }, requestId });
    return { id: quote.id, status: quote.status, version: quote.version, currency };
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
    usdcOnly(q.currency); // a draft from before ADR-008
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
    ...amountOut("shippingFee", q.shippingFeeMinor),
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
      ...amountOut("unitPrice", l.unitPriceMinor),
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
    include: { supplier: { select: { name: true } }, lines: { select: { id: true, productId: true, unitPriceMinor: true, moqUnits: true, leadDays: true, product: { select: { name: true, sku: true, baseUnit: true } } } } },
  });
  return rows.map((q) => ({ ...quoteDto(q, q.supplier.name), lineCount: q.lines.length }));
}

/**
 * Compares confirmed, unexpired USDC quotes for the given products (spec 5.4). Landed total = quantity × unit price +
 * the quote's shipping fee. Offers below the supplier's minimum are listed but cannot be the best. The score is 50% cost,
 * 30% delivery time, 20% reliability (procurement/score.ts); too little history is shown as unknown, never as a number.
 */
export async function compareQuotes(access: StoreAccess, productIds: string[], qty: number) {
  if (productIds.length === 0 || productIds.length > 50) throw new AppError("VALIDATION_FAILED", "Choose 1 to 50 products", [{ path: "productIds", message: "1 to 50 products" }]);
  for (const id of productIds) if (!isUuid(id)) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "productIds", message: "Unknown product" }]);
  const quantity = qtyFromInput(qty, "qty");
  const db = getDb();
  const { t } = await readerI18n(access.storeId);
  const products = await db.product.findMany({ where: { storeId: access.storeId, id: { in: productIds } }, select: { id: true, name: true, sku: true, baseUnit: true } });
  const lines = await db.quoteLine.findMany({
    where: {
      storeId: access.storeId,
      productId: { in: productIds },
      quote: { status: "CONFIRMED", currency: DEFAULT_CURRENCY, expiresAt: { gt: new Date() }, supplier: { status: "ACTIVE" } },
    },
    include: { quote: { select: { id: true, currency: true, shippingFeeMinor: true, expiresAt: true, supplier: { select: { id: true, name: true } } } } },
  });
  const trust = new Map<string, Awaited<ReturnType<typeof supplierTrust>>>();
  for (const id of new Set(lines.map((l) => l.quote.supplier.id))) trust.set(id, await supplierTrust(db, access.storeId, id));
  return products.map((p) => {
    const offers = lines
      .filter((l) => l.productId === p.id)
      .map((l) => {
        const landed = l.unitPriceMinor * BigInt(quantity) + l.quote.shippingFeeMinor;
        const eligible = quantity >= l.moqUnits;
        const { state, score, transactionCount } = trust.get(l.quote.supplier.id)!;
        return {
          supplierId: l.quote.supplier.id,
          supplierName: l.quote.supplier.name,
          quoteId: l.quote.id,
          quoteLineId: l.id,
          currency: l.quote.currency,
          ...amountOut("unitPrice", l.unitPriceMinor),
          moqUnits: l.moqUnits,
          leadDays: l.leadDays,
          ...amountOut("shippingFee", l.quote.shippingFeeMinor),
          ...amountOut("landedTotal", landed),
          landed,
          eligible,
          reason: eligible ? t("orders.minimumQuantityReached") : t("orders.belowMinimum", { moq: l.moqUnits }),
          expiresAt: l.quote.expiresAt.toISOString(),
          supplierTrust: { state, score, transactionCount },
        };
      });
    const ranked = scoreOffers(offers.map((o) => ({ ...o, reliability: o.supplierTrust.score }))).map((o, i) => ({ ...o, landed: undefined, reliability: undefined, rank: i + 1 }));
    return { productId: p.id, productName: p.name, sku: p.sku, baseUnit: p.baseUnit, qty: quantity, best: ranked.find((r) => r.eligible)?.quoteLineId ?? null, candidates: ranked };
  });
}
