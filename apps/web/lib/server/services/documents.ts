import { createHash } from "node:crypto";
import { commitUpload, enqueueOcr, inspectFile, OCR_JOB, type ReviewDraft, type ReviewLine } from "@stockai/documents/web";
import { foldVi } from "@stockai/domain";
import { isUniqueViolation, Prisma } from "@stockai/db";
import { AppError, type CurrencyCode, type DocumentDraftInput, LEGACY_CURRENCY } from "@stockai/shared";
import { getDb } from "../db";
import { isUuid, type StoreAccess } from "../permissions/access";
import { hitRateLimit } from "../rate-limit";
import { storeI18n } from "../text";
import { recordAudit } from "./audit";
import { getStorage, storeVerified } from "./uploads";
import { invoiceLineCost, recordCosts, type CostedMovement } from "./costs";
import { lockStoreRow } from "./procurement-common";
import { applyMovement } from "./inventory";
import { OPEN_ORDER_STATUSES, type OrderStatus } from "../procurement/state";
import type { Tx } from "./procurement-common";
import { UNLINKED_REASON_MIN_LENGTH, sharesProduct, supplierCompatible } from "../procurement/invoice-match";

/**
 * Invoice documents (spec §4). Upload → private storage + outbox job; the worker writes a draft;
 * a reviewer edits and confirms. Only confirmation writes stock (RECEIPT movements, source DOCUMENT),
 * once, in one transaction. OCR text is untrusted data throughout.
 */

const RETENTION_DAYS = 365 * 2;
const FILE_REASON_STATUS: Record<string, "FILE_TOO_LARGE" | "UNSUPPORTED_FILE" | "VALIDATION_FAILED"> = {
  TOO_LARGE: "FILE_TOO_LARGE",
  UNSUPPORTED_TYPE: "UNSUPPORTED_FILE",
  HEIC_UNSUPPORTED: "UNSUPPORTED_FILE",
};

export type DocumentDto = {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  pageCount: number | null;
  source: string;
  status: string;
  lastError: string | null;
  version: number;
  createdAt: string;
  uploadedBy: string;
  draft: null | {
    id: string;
    status: string;
    version: number;
    provider: string;
    confidence: number;
    warnings: string[];
    data: ReviewDraft;
    reviewedAt: string | null;
  };
};

type DocRow = Prisma.DocumentGetPayload<{ include: { draft: true } }>;
const toDto = (d: DocRow): DocumentDto => ({
  id: d.id,
  fileName: d.fileName,
  contentType: d.contentType,
  sizeBytes: d.sizeBytes,
  pageCount: d.pageCount,
  source: d.source,
  status: d.status,
  lastError: d.lastError,
  version: d.version,
  createdAt: d.createdAt.toISOString(),
  uploadedBy: d.uploadedBy,
  // raw_json (recognizer output) stays server-side
  draft: d.draft
    ? {
        id: d.draft.id,
        status: d.draft.status,
        version: d.draft.version,
        provider: d.draft.provider,
        confidence: Number(d.draft.confidence),
        warnings: (d.draft.errors as string[]) ?? [],
        data: d.draft.validatedJson as unknown as ReviewDraft,
        reviewedAt: d.draft.reviewedAt?.toISOString() ?? null,
      }
    : null,
});

/* ---------------- upload ---------------- */

export async function uploadDocument(
  access: StoreAccess,
  /** uploadId: the bytes came from a direct upload that already has its record */
  input: { bytes: Uint8Array; fileName: string; source: "UPLOAD" | "CAMERA"; uploadId?: string },
  requestId?: string,
): Promise<DocumentDto> {
  if (await hitRateLimit(`doc-upload:${access.storeId}:${access.userId}`, 30, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many uploads");
  const info = await inspectFile(input.bytes);
  if (!info.ok) throw new AppError(FILE_REASON_STATUS[info.reason] ?? "VALIDATION_FAILED", "The file cannot be used", { reason: info.reason });

  const db = getDb();
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const existing = await db.document.findUnique({ where: { storeId_sha256: { storeId: access.storeId, sha256 } }, select: { id: true } });
  if (existing) throw new AppError("DOCUMENT_DUPLICATE", "This file was already uploaded", { documentId: existing.id });

  const fileName = input.fileName.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 200) || "chung-tu";
  try {
    const row = await storeVerified(access, { bytes: input.bytes, contentType: info.contentType, purpose: "INVOICE", uploadId: input.uploadId }, ({ objectKey, uploadId }) => db.$transaction(async (tx) => {
      if (!(await commitUpload(tx, uploadId))) throw new AppError("UPLOAD_EXPIRED", "This upload has expired or was already used");
      const doc = await tx.document.create({
        data: {
          storeId: access.storeId,
          objectKey,
          sha256,
          contentType: info.contentType,
          sizeBytes: input.bytes.length,
          pageCount: info.pageCount,
          width: info.width,
          height: info.height,
          fileName,
          source: input.source,
          uploadedBy: access.userId,
          retentionUntil: new Date(Date.now() + RETENTION_DAYS * 86_400_000),
        },
        include: { draft: true },
      });
      await enqueueOcr(tx, { storeId: access.storeId, documentId: doc.id, attempt: 1 });
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "document.upload",
        resource: "document",
        resourceId: doc.id,
        after: { sha256, contentType: info.contentType, sizeBytes: input.bytes.length, source: input.source },
        requestId,
      });
      return doc;
    }));
    return toDto(row);
  } catch (err) {
    // a concurrent upload of the same bytes won the unique (store, sha256); the stored copy was removed
    if (isUniqueViolation(err)) {
      const winner = await db.document.findUnique({ where: { storeId_sha256: { storeId: access.storeId, sha256 } }, select: { id: true } });
      throw new AppError("DOCUMENT_DUPLICATE", "This file was already uploaded", { documentId: winner?.id });
    }
    throw err;
  }
}

/* ---------------- read ---------------- */

async function findDoc(access: StoreAccess, documentId: string) {
  if (!isUuid(documentId)) throw new AppError("NOT_FOUND", "Document not found");
  const doc = await getDb().document.findFirst({ where: { id: documentId, storeId: access.storeId }, include: { draft: true } });
  if (!doc) throw new AppError("NOT_FOUND", "Document not found");
  return doc;
}

export async function getDocument(access: StoreAccess, documentId: string): Promise<DocumentDto> {
  return toDto(await findDoc(access, documentId));
}

export async function listDocuments(access: StoreAccess, opts: { limit: number; cursor?: string }) {
  const rows = await getDb().document.findMany({
    // delivery evidence (M3) is listed on its order, not with invoices
    where: { storeId: access.storeId, source: { not: "EVIDENCE" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor && isUuid(opts.cursor) ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    include: { draft: true },
  });
  const items = rows.slice(0, opts.limit).map(toDto);
  return { items, nextCursor: rows.length > opts.limit ? items[items.length - 1]!.id : null };
}

export async function readDocumentFile(access: StoreAccess, documentId: string) {
  const doc = await findDoc(access, documentId);
  const bytes = await getStorage().get(doc.objectKey);
  if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) throw new AppError("INTERNAL", "Stored file failed its integrity check");
  return { bytes, contentType: doc.contentType, fileName: doc.fileName };
}

/* ---------------- review ---------------- */

/** Merges the person's edits with server-held evidence; client-sent confidence/candidates are ignored. */
function mergeDraft(current: ReviewDraft, input: DocumentDraftInput): ReviewDraft {
  const lines: ReviewLine[] = input.lines.map((l) => {
    const src = l.sourceIndex !== null ? current.lines[l.sourceIndex] : undefined;
    return {
      rawName: l.rawName,
      qty: l.qty,
      unit: l.unit,
      unitCostMinor: l.unitCostMinor,
      lineTotalMinor: l.lineTotalMinor,
      evidence: src?.evidence ?? "nhập tay",
      confidence: src?.confidence ?? 1,
      warnings: src?.warnings ?? [],
      candidates: src?.candidates ?? [],
      productId: l.productId,
      unitsPerUnit: l.unitsPerUnit,
      unitsKnown: true,
      include: l.include,
    };
  });
  return {
    ...current,
    supplierName: input.supplierName,
    invoiceNumber: input.invoiceNumber,
    documentDate: input.documentDate,
    // drafts written before ADR-005 are all in VND
    currency: input.currency ?? current.currency ?? LEGACY_CURRENCY,
    totalMinor: input.totalMinor,
    shippingFeeMinor: input.shippingFeeMinor,
    lines,
  };
}

async function assertProductsInStore(tx: Prisma.TransactionClient, storeId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const found = await tx.product.count({ where: { storeId, id: { in: unique } } });
  // a product id from another store looks exactly like a missing one
  if (found !== unique.length) throw new AppError("VALIDATION_FAILED", "Unknown product", [{ path: "lines.productId", message: "Unknown product" }]);
}

export async function saveDraft(access: StoreAccess, documentId: string, input: DocumentDraftInput, expectedVersion: number, requestId?: string) {
  const doc = await findDoc(access, documentId);
  if (!doc.draft || doc.draft.status !== "DRAFT" || doc.status !== "NEEDS_REVIEW") throw new AppError("DOCUMENT_STATE", "Document is not open for review");
  return getDb().$transaction(async (tx) => {
    await assertProductsInStore(tx, access.storeId, input.lines.flatMap((l) => (l.productId ? [l.productId] : [])));
    const merged = mergeDraft(doc.draft!.validatedJson as unknown as ReviewDraft, input);
    const n = await tx.extractionDraft.updateMany({
      where: { id: doc.draft!.id, storeId: access.storeId, version: expectedVersion, status: "DRAFT" },
      data: { validatedJson: merged as unknown as Prisma.InputJsonValue, version: { increment: 1 } },
    });
    if (n.count === 0) throw new AppError("VERSION_CONFLICT", "The draft changed since it was loaded");
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "document.draft_save", resource: "document", resourceId: doc.id, requestId });
    return toDto((await tx.document.findUniqueOrThrow({ where: { id: doc.id }, include: { draft: true } })));
  });
}

/** Duplicate identity of an invoice: supplier + number (or number + date when no supplier). */
export function invoiceKey(input: Pick<DocumentDraftInput, "supplierName" | "invoiceNumber" | "documentDate">): string | null {
  const number = input.invoiceNumber?.trim().toUpperCase().replace(/\s+/g, "");
  if (!number) return null;
  const supplier = input.supplierName ? foldVi(input.supplierName).replace(/[^a-z0-9]+/g, "") : "";
  return supplier ? `${supplier}|${number}` : `-|${number}|${input.documentDate ?? ""}`;
}

export type ConfirmResult = { documentId: string; movements: number; receivedUnits: number };

export type ConfirmDocumentInput = DocumentDraftInput & { purchaseOrderId?: string | null; unlinkedReason?: string | null };

/**
 * Resolves the order an invoice belongs to (ADR-003, one business receipt = one stock movement):
 * - linked (purchaseOrderId): the invoice documents that order. Its goods come from the receipt, so the invoice
 *   adds no stock.
 * - not linked, but it matches an open order (same supplier, shared product): refused unless the reviewer gives a
 *   reason; with a reason the invoice keeps its M1 stock effect and is recorded as such.
 */
async function resolveInvoiceOrder(tx: Tx, storeId: string, input: ConfirmDocumentInput, productIds: string[]) {
  if (input.purchaseOrderId) {
    const po = await tx.purchaseOrder.findFirst({
      where: { id: input.purchaseOrderId, storeId },
      select: { id: true, number: true, status: true, supplier: { select: { name: true } } },
    });
    if (!po) throw new AppError("NOT_FOUND", "Order not found");
    if (po.status === "CANCELED" || po.status === "REJECTED") throw new AppError("VALIDATION_FAILED", "This order was canceled or rejected", { orderNumber: po.number });
    if (!supplierCompatible(po.supplier.name, input.supplierName)) {
      throw new AppError("INVOICE_SUPPLIER_MISMATCH", "The supplier on the invoice is not the supplier of this order", { orderNumber: po.number });
    }
    return { linkedOrderId: po.id, orderNumber: po.number, matched: [] as string[] };
  }
  const open = await tx.purchaseOrder.findMany({
    where: { storeId, status: { in: [...OPEN_ORDER_STATUSES] as OrderStatus[] } },
    select: { id: true, number: true, supplier: { select: { name: true } }, lines: { select: { productId: true } } },
  });
  const matched = open.filter(
    (o) => supplierCompatible(o.supplier.name, input.supplierName) && sharesProduct(o.lines.map((l) => l.productId), productIds),
  );
  if (matched.length > 0 && (input.unlinkedReason ?? "").trim().length < UNLINKED_REASON_MIN_LENGTH) {
    throw new AppError("INVOICE_MATCHES_ORDER", "This invoice matches an open order. Link it to that order, or enter why it must still add stock.", {
      orderNumbers: matched.map((o) => o.number),
    });
  }
  return { linkedOrderId: null, orderNumber: null, matched: matched.map((o) => o.number) };
}

export async function confirmDocument(
  access: StoreAccess,
  documentId: string,
  input: ConfirmDocumentInput,
  expectedVersion: number,
  requestId?: string,
): Promise<ConfirmResult> {
  const doc = await findDoc(access, documentId);
  if (!doc.draft || doc.draft.status !== "DRAFT" || doc.status !== "NEEDS_REVIEW") throw new AppError("DOCUMENT_STATE", "Document is not open for review");
  const key = invoiceKey(input);
  const db = getDb();
  if (key) {
    const dup = await db.extractionDraft.findFirst({ where: { storeId: access.storeId, invoiceKey: key, status: "CONFIRMED" }, select: { documentId: true } });
    if (dup) throw new AppError("DUPLICATE_INVOICE", "An invoice with this supplier and number was already confirmed", { documentId: dup.documentId });
  }
  try {
    return await db.$transaction(async (tx) => {
      await lockStoreRow(tx, access.storeId);
      const included = input.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.include);
      await assertProductsInStore(tx, access.storeId, included.map(({ l }) => l.productId!));
      const merged = mergeDraft(doc.draft!.validatedJson as unknown as ReviewDraft, input);
      const productIds = included.map(({ l }) => l.productId!);
      const link = await resolveInvoiceOrder(tx, access.storeId, input, productIds);
      // the version check makes a double click or two reviewers confirm at most once
      const n = await tx.extractionDraft.updateMany({
        where: { id: doc.draft!.id, storeId: access.storeId, version: expectedVersion, status: "DRAFT" },
        data: {
          validatedJson: merged as unknown as Prisma.InputJsonValue,
          status: "CONFIRMED",
          invoiceKey: key,
          purchaseOrderId: link.linkedOrderId,
          reviewedBy: access.userId,
          reviewedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (n.count === 0) throw new AppError("VERSION_CONFLICT", "The draft changed since it was loaded");
      const d = await tx.document.updateMany({ where: { id: doc.id, storeId: access.storeId, status: "NEEDS_REVIEW" }, data: { status: "CONFIRMED", version: { increment: 1 } } });
      if (d.count === 0) throw new AppError("DOCUMENT_STATE", "Document is not open for review");

      // a linked invoice adds no stock: its goods are counted once, by the goods receipt
      let units = 0;
      const stocked: CostedMovement[] = [];
      const reason = (await storeI18n(access.storeId, tx)).t("reason.document", { name: input.invoiceNumber ?? doc.fileName }).slice(0, 500);
      for (const { l, i } of link.linkedOrderId ? [] : included) {
        const delta = l.qty * l.unitsPerUnit;
        units += delta;
        const movement = await applyMovement(tx, {
          storeId: access.storeId,
          productId: l.productId!,
          type: "RECEIPT",
          delta,
          sourceType: "DOCUMENT",
          sourceId: doc.id,
          sourceLine: i,
          actorId: access.userId,
          reason,
        });
        stocked.push({ movement, cost: invoiceLineCost(merged.currency, l) });
      }
      await recordCosts(tx, access.storeId, stocked);
      const stockFromInvoice = !link.linkedOrderId;
      const result = {
        documentId: doc.id,
        movements: stockFromInvoice ? included.length : 0,
        receivedUnits: units,
        linkedOrderId: link.linkedOrderId,
        stockFromInvoice,
      };
      await recordAudit(tx, {
        storeId: access.storeId,
        actorId: access.userId,
        action: "document.confirm",
        resource: "document",
        resourceId: doc.id,
        after: {
          ...result,
          invoiceKey: key,
          currency: merged.currency,
          totalMinor: input.totalMinor,
          matchedOrders: link.matched,
          unlinkedReason: link.linkedOrderId || link.matched.length === 0 ? null : (input.unlinkedReason ?? "").trim().slice(0, 300),
        },
        requestId,
      });
      return result;
    });
  } catch (err) {
    if (isUniqueViolation(err) && JSON.stringify((err as { meta?: unknown }).meta ?? {}).includes("invoice_key")) {
      throw new AppError("DUPLICATE_INVOICE", "An invoice with this supplier and number was already confirmed");
    }
    throw err;
  }
}

/* ---------------- failure paths ---------------- */

/** Queue another OCR attempt for a failed document (new outbox job, attempt n+1). */
export async function retryDocument(access: StoreAccess, documentId: string, requestId?: string) {
  if (await hitRateLimit(`doc-retry:${access.storeId}:${access.userId}`, 20, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many retries");
  const doc = await findDoc(access, documentId);
  if (doc.status !== "FAILED" || doc.draft) throw new AppError("DOCUMENT_STATE", "Only a failed document can be retried");
  return getDb().$transaction(async (tx) => {
    const jobs = await tx.outboxJob.count({ where: { type: OCR_JOB, aggregateId: doc.id } });
    if (jobs >= 5) throw new AppError("DOCUMENT_STATE", "Too many attempts; enter the lines by hand");
    const n = await tx.document.updateMany({ where: { id: doc.id, storeId: access.storeId, status: "FAILED" }, data: { status: "QUEUED", lastError: null, version: { increment: 1 } } });
    if (n.count === 0) throw new AppError("DOCUMENT_STATE", "Only a failed document can be retried");
    await enqueueOcr(tx, { storeId: access.storeId, documentId: doc.id, attempt: jobs + 1 });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "document.retry", resource: "document", resourceId: doc.id, requestId });
    return toDto(await tx.document.findUniqueOrThrow({ where: { id: doc.id }, include: { draft: true } }));
  });
}

/** When OCR cannot read the file: an empty draft the person fills in next to the original. */
export async function startManualEntry(access: StoreAccess, documentId: string, requestId?: string) {
  const doc = await findDoc(access, documentId);
  if (doc.status !== "FAILED" || doc.draft) throw new AppError("DOCUMENT_STATE", "Manual entry is for documents OCR could not read");
  const store = await getDb().store.findUniqueOrThrow({ where: { id: access.storeId }, select: { currency: true } });
  const empty: ReviewDraft = {
    documentType: "INVOICE",
    supplierName: null,
    invoiceNumber: null,
    documentDate: null,
    currency: store.currency as CurrencyCode,
    lines: [],
    shippingFeeMinor: null,
    totalMinor: null,
    warnings: [],
    confidence: 0,
    provider: "manual",
    ocrConfidence: 0,
  };
  return getDb().$transaction(async (tx) => {
    const n = await tx.document.updateMany({ where: { id: doc.id, storeId: access.storeId, status: "FAILED" }, data: { status: "NEEDS_REVIEW", version: { increment: 1 } } });
    if (n.count === 0) throw new AppError("DOCUMENT_STATE", "Manual entry is for documents OCR could not read");
    await tx.extractionDraft.create({
      data: { storeId: access.storeId, documentId: doc.id, provider: "manual", rawJson: { provider: "manual", lines: [] }, validatedJson: empty as unknown as Prisma.InputJsonValue, confidence: new Prisma.Decimal(0), errors: [] },
    });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "document.manual", resource: "document", resourceId: doc.id, requestId });
    return toDto(await tx.document.findUniqueOrThrow({ where: { id: doc.id }, include: { draft: true } }));
  });
}

/** Set a document aside (wrong photo, not an invoice). Confirmed documents cannot be discarded. */
export async function discardDocument(access: StoreAccess, documentId: string, requestId?: string) {
  const doc = await findDoc(access, documentId);
  if (doc.status === "CONFIRMED" || doc.status === "DISCARDED") throw new AppError("DOCUMENT_STATE", "This document cannot be discarded");
  return getDb().$transaction(async (tx) => {
    const n = await tx.document.updateMany({
      where: { id: doc.id, storeId: access.storeId, status: { notIn: ["CONFIRMED", "DISCARDED"] } },
      data: { status: "DISCARDED", version: { increment: 1 } },
    });
    if (n.count === 0) throw new AppError("DOCUMENT_STATE", "This document cannot be discarded");
    if (doc.draft?.status === "DRAFT") {
      await tx.extractionDraft.update({ where: { id: doc.draft.id }, data: { status: "DISCARDED", reviewedBy: access.userId, reviewedAt: new Date() } });
    }
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "document.discard", resource: "document", resourceId: doc.id, requestId });
    return toDto(await tx.document.findUniqueOrThrow({ where: { id: doc.id }, include: { draft: true } }));
  });
}
