import { createHash } from "node:crypto";
import { AppError } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { latestTerm } from "./escrow";
import { withStoreLock } from "./procurement-common";
import { loadOrder } from "./orders";
import { seesPayments } from "./payments";
import { getStorage, storeVerified } from "./uploads";
import { commitUpload, inspectFile } from "@stockai/documents/web";
import { isUniqueViolation } from "@stockai/db";
import { hitRateLimit } from "../rate-limit";
import { LIVE_RESOLVER_LINK, liveResolverLink } from "../procurement/links";
import type { OrderStatus } from "../procurement/state";
import { FILE_PROOF_KINDS, PROOF_KINDS, evidenceManifest, proofHashOf, type ProofKind } from "../procurement/evidence";

/**
 * Buyer protection, off-chain part (ADR-001). Disputes, delivery proofs and the processing log. No money moves
 * here: a dispute is a case file. Escrow is a port for M4 and is not called from M3.
 */

const EVIDENCE_RETENTION_DAYS = 365 * 2;
/** a dispute needs a confirmed order: nothing is disputed while the order is still a draft or unanswered */
const DISPUTABLE: readonly OrderStatus[] = ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "RECEIVED", "CLOSED"];
export const DISPUTE_REASONS = ["NOT_DELIVERED", "SHORT_DELIVERY", "WRONG_ITEM", "DAMAGED", "LATE", "OTHER"] as const;

/** Delivery evidence is stored privately with its own source; it is never sent to OCR or listed as an invoice. */
export async function uploadEvidence(access: StoreAccess, input: { bytes: Uint8Array; fileName: string; uploadId?: string }, requestId?: string) {
  if (!hasPermission(access, "order.receive")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (await hitRateLimit(`evidence-upload:${access.storeId}:${access.userId}`, 60, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many uploads");
  const info = await inspectFile(input.bytes);
  if (!info.ok) throw new AppError("UNSUPPORTED_FILE", "The file cannot be used", { reason: info.reason });
  const db = getDb();
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const existing = await db.document.findUnique({ where: { storeId_sha256: { storeId: access.storeId, sha256 } }, select: { id: true } });
  if (existing) throw new AppError("DOCUMENT_DUPLICATE", "This file was already uploaded", { documentId: existing.id });
  const fileName = input.fileName.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 200) || "bang-chung";
  const doc = await storeVerified(access, { bytes: input.bytes, contentType: info.contentType, purpose: "EVIDENCE", uploadId: input.uploadId }, ({ objectKey, uploadId }) => db.$transaction(async (tx) => {
    if (!(await commitUpload(tx, uploadId))) throw new AppError("UPLOAD_EXPIRED", "This upload has expired or was already used");
    const row = await tx.document.create({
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
        source: "EVIDENCE",
        status: "CONFIRMED",
        uploadedBy: access.userId,
        retentionUntil: new Date(Date.now() + EVIDENCE_RETENTION_DAYS * 86_400_000),
      },
    });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "evidence.upload", resource: "document", resourceId: row.id, after: { sizeBytes: row.sizeBytes, contentType: row.contentType }, requestId });
    return row;
  })).catch(async (err) => {
    // the same bytes were uploaded at the same moment: point at the copy that was kept
    if (!isUniqueViolation(err)) throw err;
    const winner = await db.document.findUnique({ where: { storeId_sha256: { storeId: access.storeId, sha256 } }, select: { id: true } });
    throw new AppError("DOCUMENT_DUPLICATE", "This file was already uploaded", { documentId: winner?.id });
  });
  return { id: doc.id, contentType: doc.contentType, sizeBytes: doc.sizeBytes, fileName: doc.fileName };
}

/** Private evidence file, for a member with order access (served by the file route). */
export async function readEvidence(access: StoreAccess, documentId: string) {
  if (!isUuid(documentId)) throw new AppError("NOT_FOUND", "Document not found");
  const doc = await getDb().document.findFirst({ where: { id: documentId, storeId: access.storeId, source: "EVIDENCE" }, include: { _count: { select: { paymentEntries: true, deliveryProofs: true } } } });
  // proof of a payment (a bank transfer, a cash receipt) is for the people who may see payments
  if (!doc || (doc._count.paymentEntries > 0 && doc._count.deliveryProofs === 0 && !seesPayments(access))) throw new AppError("NOT_FOUND", "Document not found");
  const bytes = await getStorage().get(doc.objectKey);
  if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) throw new AppError("INTERNAL", "Stored file failed its integrity check");
  return { bytes, contentType: doc.contentType, fileName: doc.fileName };
}

export async function addDeliveryProof(
  access: StoreAccess,
  orderId: string,
  input: { kind: unknown; documentId?: unknown; trackingNumber?: unknown; note?: unknown },
  requestId?: string,
) {
  if (!hasPermission(access, "order.receive")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const kind = PROOF_KINDS.find((k) => k === input.kind) as ProofKind | undefined;
  if (!kind) throw new AppError("VALIDATION_FAILED", "Choose a proof type", [{ path: "kind", message: PROOF_KINDS.join(", ") }]);
  const trackingNumber = typeof input.trackingNumber === "string" ? input.trackingNumber.trim().slice(0, 80) : null;
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) || null : null;
  const documentId = typeof input.documentId === "string" && isUuid(input.documentId) ? input.documentId : null;
  if (FILE_PROOF_KINDS.includes(kind) && !documentId) throw new AppError("VALIDATION_FAILED", "Attach the file first", [{ path: "documentId", message: "Required" }]);
  if (kind === "TRACKING" && (!trackingNumber || trackingNumber.length < 3)) throw new AppError("VALIDATION_FAILED", "Enter the tracking number", [{ path: "trackingNumber", message: "Required" }]);
  if (kind === "NOTE" && !note) throw new AppError("VALIDATION_FAILED", "Write the note", [{ path: "note", message: "Required" }]);
  return getDb().$transaction(async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    let documentSha256: string | null = null;
    if (documentId) {
      // the evidence file must belong to this store; its hash is copied into the proof (the file is immutable)
      const doc = await tx.document.findFirst({ where: { id: documentId, storeId: access.storeId, source: "EVIDENCE" }, select: { id: true, sha256: true } });
      if (!doc) throw new AppError("NOT_FOUND", "Document not found");
      documentSha256 = doc.sha256;
    }
    const record = {
      orderId: o.id,
      kind,
      documentSha256,
      trackingNumber: trackingNumber || null,
      note,
      recordedBy: access.userId,
      at: new Date(),
    };
    // append-only row: a new proof never edits an older one
    const proof = await tx.deliveryProof.create({
      data: {
        storeId: access.storeId,
        orderId: o.id,
        kind,
        documentId,
        documentSha256,
        manifestVersion: 1,
        proofHash: proofHashOf(record),
        trackingNumber: record.trackingNumber,
        note,
        recordedBy: access.userId,
        at: record.at,
      },
    });
    const open = await tx.dispute.findFirst({ where: { orderId: o.id, status: "OPEN" }, select: { id: true } });
    if (open) {
      await tx.disputeEvent.create({ data: { storeId: access.storeId, disputeId: open.id, action: "proof_added", actorId: access.userId, note: kind } });
    }
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "delivery_proof.add", resource: "purchase_order", resourceId: o.id, after: { proofId: proof.id, kind, proofHash: proof.proofHash }, requestId });
    return { id: proof.id, kind, documentId, documentSha256, proofHash: proof.proofHash, trackingNumber: proof.trackingNumber, note, at: proof.at.toISOString() };
  });
}

export async function openDispute(access: StoreAccess, orderId: string, input: { reason: unknown; description: unknown }, requestId?: string) {
  if (!hasPermission(access, "order.receive")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const reason = DISPUTE_REASONS.find((r) => r === input.reason);
  if (!reason) throw new AppError("VALIDATION_FAILED", "Choose a reason", [{ path: "reason", message: "Unknown reason" }]);
  const description = typeof input.description === "string" ? input.description.trim().slice(0, 1000) : "";
  if (description.length < 5) throw new AppError("VALIDATION_FAILED", "Describe the problem", [{ path: "description", message: "At least 5 characters" }]);
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, orderId);
    if (!DISPUTABLE.includes(o.status as OrderStatus)) {
      throw new AppError("DISPUTE_NOT_ALLOWED", "A dispute can be opened only after the order was confirmed", { status: o.status });
    }
    const existing = await tx.dispute.findFirst({ where: { orderId: o.id, status: "OPEN" }, select: { id: true } });
    if (existing) throw new AppError("DISPUTE_ALREADY_OPEN", "This order already has an open dispute", { disputeId: existing.id });
    // freeze the evidence the case is about: the manifest hash of every proof that exists when the case opens
    const proofs = await tx.deliveryProof.findMany({ where: { storeId: access.storeId, orderId: o.id }, select: { proofHash: true, kind: true, documentSha256: true, at: true } });
    const manifest = evidenceManifest(
      o.id,
      proofs.map((p) => ({ proofHash: p.proofHash, kind: p.kind as ProofKind, documentSha256: p.documentSha256, at: p.at.toISOString() })),
    );
    const dispute = await tx.dispute.create({
      data: {
        storeId: access.storeId,
        orderId: o.id,
        reason,
        description,
        openedBy: access.userId,
        evidenceHash: manifest.evidenceHash,
        evidenceCount: manifest.count,
        evidenceSnapshotAt: new Date(),
      },
    });
    await tx.disputeEvent.create({ data: { storeId: access.storeId, disputeId: dispute.id, action: "open", actorId: access.userId, note: reason } });
    await tx.purchaseOrder.update({ where: { id: o.id }, data: { disputed: true } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "dispute.open", resource: "dispute", resourceId: dispute.id, after: { orderId: o.id, reason, evidenceHash: manifest.evidenceHash, evidenceCount: manifest.count }, requestId });
    return { id: dispute.id, status: dispute.status, reason };
  });
}

export async function resolveDispute(access: StoreAccess, disputeId: string, input: { resolutionNote: unknown }, requestId?: string) {
  if (!hasPermission(access, "order.approve")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  if (!isUuid(disputeId)) throw new AppError("NOT_FOUND", "Dispute not found");
  const note = typeof input.resolutionNote === "string" ? input.resolutionNote.trim().slice(0, 1000) : "";
  if (note.length < 5) throw new AppError("VALIDATION_FAILED", "Write how the dispute was resolved", [{ path: "resolutionNote", message: "At least 5 characters" }]);
  return getDb().$transaction(async (tx) => {
    const d = await tx.dispute.findFirst({ where: { id: disputeId, storeId: access.storeId } });
    if (!d) throw new AppError("NOT_FOUND", "Dispute not found");
    if (d.status !== "OPEN") throw new AppError("DISPUTE_NOT_OPEN", "This dispute is already resolved");
    // the record stays open as long as its money is: closing it would also end the resolver's link
    if ((await latestTerm(tx, access.storeId, d.orderId))?.escrowOrder?.state === "Disputed") throw new AppError("ESCROW_OPEN", "The dispute is still open on the chain");
    const res = await tx.dispute.updateMany({ where: { id: d.id, status: "OPEN" }, data: { status: "RESOLVED", resolutionNote: note, resolvedBy: access.userId, resolvedAt: new Date(), version: { increment: 1 } } });
    if (res.count !== 1) throw new AppError("DISPUTE_NOT_OPEN", "This dispute is already resolved");
    await tx.disputeEvent.create({ data: { storeId: access.storeId, disputeId: d.id, action: "resolve", actorId: access.userId, note } });
    const stillOpen = await tx.dispute.count({ where: { orderId: d.orderId, status: "OPEN" } });
    if (stillOpen === 0) await tx.purchaseOrder.update({ where: { id: d.orderId }, data: { disputed: false } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "dispute.resolve", resource: "dispute", resourceId: d.id, after: { orderId: d.orderId }, requestId });
    return { id: d.id, status: "RESOLVED" as const };
  });
}

export async function listDisputes(access: StoreAccess, opts: { status?: "OPEN" | "RESOLVED" } = {}) {
  const rows = await getDb().dispute.findMany({
    where: { storeId: access.storeId, ...(opts.status ? { status: opts.status } : {}) },
    orderBy: { openedAt: "desc" },
    take: 100,
    include: { order: { select: { id: true, number: true, supplier: { select: { name: true } } } }, events: { orderBy: { at: "asc" } }, links: LIVE_RESOLVER_LINK },
  });
  return rows.map((d) => ({
    id: d.id,
    status: d.status,
    reason: d.reason,
    description: d.description,
    openedAt: d.openedAt.toISOString(),
    resolvedAt: d.resolvedAt?.toISOString() ?? null,
    resolutionNote: d.resolutionNote,
    order: { id: d.order.id, number: d.order.number, supplierName: d.order.supplier.name },
    resolverLink: liveResolverLink(access, d),
    timeline: d.events.map((e) => ({ action: e.action, actorId: e.actorId, note: e.note, at: e.at.toISOString() })),
  }));
}

