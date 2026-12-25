import { createHmac, timingSafeEqual } from "node:crypto";
import { syncVault } from "@stockai/chain/db";
import { AppError } from "@stockai/shared";
import { onChain } from "../chain/config";
import { getDb } from "../db";
import { getEnv } from "../env";
import { hashObject } from "../hash";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { requireAmount } from "../procurement/money";
import { recordAudit } from "./audit";
import { latestTerm } from "./escrow";
import { supplierEscrow } from "./supplier-escrow";

/**
 * The resolver's page (ADR-001 D7). The resolver is not a member of the store: a link shows one disputed order, and
 * only the resolver's own wallet can decide it. The link is derived from the dispute, so nothing new is stored; it
 * stops working when the dispute is closed in StockAI.
 */
const mac = (id: string) => createHmac("sha256", getEnv().AUTH_SECRET).update(`resolver-case|${id}`).digest();
const tokenOf = (id: string) => Buffer.concat([Buffer.from(id.replaceAll("-", ""), "hex"), mac(id)]).toString("base64url");

function disputeIdOf(token: string): string {
  const raw = Buffer.from(token, "base64url");
  if (raw.length !== 48) throw new AppError("LINK_INVALID", "This link is not valid");
  const h = raw.subarray(0, 16).toString("hex");
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  if (!timingSafeEqual(raw.subarray(16), mac(id))) throw new AppError("LINK_INVALID", "This link is not valid");
  return id;
}

export async function resolverLink(access: StoreAccess, disputeId: string) {
  if (!hasPermission(access, "treasury.manage")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const d = isUuid(disputeId) ? await getDb().dispute.findFirst({ where: { id: disputeId, storeId: access.storeId, status: "OPEN" }, select: { id: true } }) : null;
  if (!d) throw new AppError("NOT_FOUND", "Dispute not found");
  return { url: `${new URL(getEnv().APP_URL).origin}/resolver#${tokenOf(d.id)}` };
}

async function loadCase(token: string) {
  const d = await getDb().dispute.findUnique({
    where: { id: disputeIdOf(token) },
    include: { store: { select: { name: true } }, events: { orderBy: { at: "asc" } }, order: { select: { id: true, number: true, currency: true, totalMinor: true, supplier: { select: { name: true } }, lines: { include: { product: { select: { name: true, baseUnit: true } } }, orderBy: { id: "asc" } }, proofs: { orderBy: { at: "asc" } } } } },
  });
  if (!d) throw new AppError("LINK_INVALID", "This link is not valid");
  if (d.status !== "OPEN") throw new AppError("LINK_REVOKED", "This dispute is closed");
  return d;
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
  const d = await loadCase(token);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 1000) : "";
  if (reason.length < 10) throw new AppError("VALIDATION_FAILED", "Give the reasons for the decision", [{ path: "reason", message: "At least 10 characters" }]);
  const amount = requireAmount(input, "supplierAmount");
  return getDb().$transaction(async (tx) => {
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
