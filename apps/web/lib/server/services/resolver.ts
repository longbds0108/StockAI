import { syncVault } from "@stockai/chain/db";
import type { Db } from "@stockai/db";
import { AppError } from "@stockai/shared";
import { onChain } from "../chain/config";
import { getDb } from "../db";
import { hashObject } from "../hash";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { hashLinkToken, LINK_DEFAULT_HOURS, newLinkToken, resolverLinkUrl } from "../procurement/links";
import { requireAmount } from "../procurement/money";
import { recordAudit } from "./audit";
import { latestTerm } from "./escrow";
import { withStoreLock, type Tx } from "./procurement-common";
import { supplierEscrow } from "./supplier-escrow";

/**
 * The resolver's page (ADR-001 D7). The resolver is not a member of the store: a link shows one disputed order, and
 * only the resolver's own wallet can decide it. Like the supplier's link, its token is random, only the hash is stored,
 * and it ends by itself, when the store revokes or replaces it, and when the dispute is closed in StockAI.
 */
export async function createResolverLink(access: StoreAccess, disputeId: string, requestId?: string) {
  if (!hasPermission(access, "treasury.manage")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  return withStoreLock(access.storeId, async (tx) => {
    const d = isUuid(disputeId) ? await tx.dispute.findFirst({ where: { id: disputeId, storeId: access.storeId, status: "OPEN" }, select: { id: true } }) : null;
    if (!d) throw new AppError("NOT_FOUND", "Dispute not found");
    // one live link per dispute: a new one replaces the one before
    await tx.resolverLink.updateMany({ where: { disputeId: d.id, storeId: access.storeId, revokedAt: null }, data: { revokedAt: new Date() } });
    const token = newLinkToken();
    const expiresAt = new Date(Date.now() + LINK_DEFAULT_HOURS * 3_600_000);
    const link = await tx.resolverLink.create({ data: { storeId: access.storeId, disputeId: d.id, tokenHash: hashLinkToken(token), expiresAt, createdBy: access.userId } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "resolver_link.create", resource: "resolver_link", resourceId: link.id, after: { disputeId: d.id, expiresAt: expiresAt.toISOString() }, requestId });
    return { url: resolverLinkUrl(token), expiresAt: expiresAt.toISOString() };
  });
}

export async function revokeResolverLink(access: StoreAccess, disputeId: string, requestId?: string) {
  if (!hasPermission(access, "treasury.manage")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  return withStoreLock(access.storeId, async (tx) => {
    const d = isUuid(disputeId) ? await tx.dispute.findFirst({ where: { id: disputeId, storeId: access.storeId }, select: { id: true } }) : null;
    if (!d) throw new AppError("NOT_FOUND", "Dispute not found");
    const { count } = await tx.resolverLink.updateMany({ where: { disputeId: d.id, storeId: access.storeId, revokedAt: null }, data: { revokedAt: new Date() } });
    await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "resolver_link.revoke", resource: "dispute", resourceId: d.id, after: { revoked: count }, requestId });
    return { revoked: count };
  });
}

async function loadCase(token: string, db: Db | Tx = getDb()) {
  const link = await db.resolverLink.findUnique({
    where: { tokenHash: hashLinkToken(token) },
    include: { dispute: { include: { store: { select: { name: true } }, events: { orderBy: { at: "asc" } }, order: { select: { id: true, number: true, currency: true, totalMinor: true, supplier: { select: { name: true } }, lines: { include: { product: { select: { name: true, baseUnit: true } } }, orderBy: { id: "asc" } }, proofs: { orderBy: { at: "asc" } } } } } } },
  });
  if (!link) throw new AppError("LINK_INVALID", "This link is not valid");
  if (link.revokedAt) throw new AppError("LINK_REVOKED", "This link was cancelled by the store");
  if (link.dispute.status !== "OPEN") throw new AppError("LINK_REVOKED", "This dispute is closed");
  if (link.expiresAt.getTime() <= Date.now()) throw new AppError("LINK_EXPIRED", "This link has expired");
  return link.dispute;
}

export async function viewCase(token: string, opts: { refresh?: boolean } = {}) {
  const d = await loadCase(token);
  if (opts.refresh) {
    const vault = await getDb().chainVault.findUnique({ where: { storeId: d.storeId }, select: { id: true } });
    if (vault) await onChain((c) => syncVault(getDb(), c, vault.id, { maxChunks: 3 }));
  }
  const escrow = await supplierEscrow(d.storeId, d.orderId);
  const vault = await getDb().chainVault.findUnique({ where: { storeId: d.storeId }, select: { resolver: true } });
  return {
    storeName: d.store.name,
    supplierName: d.order.supplier.name,
    number: d.order.number,
    currency: d.order.currency,
    totalMinor: d.order.totalMinor.toString(),
    reason: d.reason,
    description: d.description,
    openedAt: d.openedAt.toISOString(),
    evidenceHash: d.evidenceHash,
    lines: d.order.lines.map((l) => ({ productName: l.product.name, baseUnit: l.product.baseUnit, qtyOrdered: l.qtyOrdered, qtyReceived: l.qtyReceived })),
    // files stay private: the resolver asks the two sides for them and compares the hashes
    proofs: d.order.proofs.map((p) => ({ kind: p.kind, trackingNumber: p.trackingNumber, note: p.note, documentSha256: p.documentSha256, at: p.at.toISOString() })),
    resolver: vault?.resolver ?? null,
    escrow,
  };
}

/** Stores the reasons before the resolver signs. The hash goes on the chain, the text stays here. */
export async function recordDecision(token: string, input: { supplierAmountMinor?: unknown; reason?: unknown }, requestId?: string) {
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 1000) : "";
  if (reason.length < 10) throw new AppError("VALIDATION_FAILED", "Give the reasons for the decision", [{ path: "reason", message: "At least 10 characters" }]);
  const amount = requireAmount(input, "supplierAmount");
  return getDb().$transaction(async (tx) => {
    const d = await loadCase(token, tx);
    const term = await latestTerm(tx, d.storeId, d.orderId);
    if (term?.escrowOrder?.state !== "Disputed") throw new AppError("INVALID_TRANSITION", "The escrow is not in dispute on the chain", { state: term?.escrowOrder?.state });
    if (amount > term.paymentAmountUnits) throw new AppError("VALIDATION_FAILED", "More than the locked amount", [{ path: "supplierAmountMinor", message: "Too large" }]);
    const decision = { type: "stockai-decision", v: 1, disputeId: d.id, chainOrderId: term.chainOrderId, supplierAmount: amount.toString(), reason };
    const decisionHash = hashObject(decision);
    // the resolver has no account: the event names the dispute itself as its source
    await tx.disputeEvent.create({ data: { storeId: d.storeId, disputeId: d.id, action: "resolver_decision", actorId: d.id, note: `${amount} | ${decisionHash} | ${reason}` } });
    await recordAudit(tx, { storeId: d.storeId, actorId: null, action: "dispute.resolver_decision", resource: "dispute", resourceId: d.id, after: decision, requestId });
    return { decisionHash: `0x${decisionHash}`, supplierAmountMinor: amount.toString() };
  });
}
