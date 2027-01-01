import { CHAIN_ID, DEFAULT_RPC, explorerTx, readOrder, readProposal } from "@stockai/chain";
import { syncVault } from "@stockai/chain/db";
import { AppError } from "@stockai/shared";
import type { Address, Hex } from "viem";
import { chainConfig, onChain } from "../chain/config";
import { getDb } from "../db";
import { proofHashOf } from "../procurement/evidence";
import { recordAudit } from "./audit";
import { latestTerm } from "./escrow";
import { findCurrentLink } from "./supplier-links";

/**
 * The supplier's side of an escrow, on the page of the order link. The supplier signs with an ordinary wallet of
 * their own; StockAI only shows the state and reads the result. The link lets nobody act: the contract accepts
 * these steps from the supplier's wallet alone.
 */
export async function supplierEscrow(storeId: string, orderId: string, live = false) {
  const db = getDb();
  const term = await latestTerm(db, storeId, orderId);
  const config = chainConfig();
  if (!term?.escrowOrder || !config) return null;
  const vault = await db.chainVault.findUniqueOrThrow({ where: { id: term.vaultId }, select: { address: true, factory: true } });
  // an open proposal of the other side decides which buttons make sense; the page still works when the chain is silent
  const [proposal, now] = live
    ? await onChain((c) => Promise.all([readProposal(c, vault.address as Address, term.chainOrderId as Hex), readOrder(c, vault.address as Address, term.chainOrderId as Hex)]))
    : [null, null];
  const e = term.escrowOrder;
  const events = await db.chainEvent.findMany({ where: { storeId, chainOrderId: term.chainOrderId }, orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }] });
  return {
    chainId: CHAIN_ID,
    local: config.local,
    // for the reader's own wallet. The server's address may hold a key, so only the public one leaves the server
    rpcUrl: config.local ? config.rpcUrl : DEFAULT_RPC,
    vault: vault.address,
    factory: vault.factory,
    id: term.chainOrderId,
    supplier: term.supplierWallet.address,
    amountMinor: term.paymentAmountUnits.toString(),
    state: now?.state ?? e.state,
    releasedMinor: e.releasedUnits.toString(),
    refundedMinor: e.refundedUnits.toString(),
    confirmationDeadline: term.confirmationDeadline.toISOString(),
    shippingDeadline: term.shippingDeadline.toISOString(),
    inspectionDeadline: term.inspectionDeadline.toISOString(),
    /** the buyer neither paid nor disputed in time: anyone may now bring the order before the resolver */
    inspectionOver: term.inspectionDeadline.getTime() < Date.now(),
    proposal: proposal && { ...proposal, byBuyer: proposal.by !== term.supplierWallet.address.toLowerCase() },
    evidence: events.map((v) => ({ id: v.id, name: v.eventName, at: v.blockTime.toISOString(), txHash: v.txHash, explorerUrl: explorerTx(v.txHash, config.rpcUrl) })),
  };
}
export type SupplierEscrowDto = NonNullable<Awaited<ReturnType<typeof supplierEscrow>>>;

export async function refreshSupplierEscrow(token: string) {
  const link = await findCurrentLink(token);
  const vault = await getDb().chainVault.findUnique({ where: { storeId: link.storeId }, select: { id: true } });
  if (vault) await onChain((c) => syncVault(getDb(), c, vault.id, { maxChunks: 3 }));
  return supplierEscrow(link.storeId, link.orderId, true);
}

export async function declareShipment(token: string, input: { trackingNumber?: unknown; note?: unknown }, requestId?: string) {
  const link = await findCurrentLink(token);
  const trackingNumber = typeof input.trackingNumber === "string" ? input.trackingNumber.trim().slice(0, 80) : "";
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) || null : null;
  if (trackingNumber.length < 3) throw new AppError("VALIDATION_FAILED", "Enter the tracking number or the delivery note number", [{ path: "trackingNumber", message: "Required" }]);
  return getDb().$transaction(async (tx) => {
    const term = await latestTerm(tx, link.storeId, link.orderId);
    if (term?.escrowOrder?.state !== "Confirmed") throw new AppError("INVALID_TRANSITION", "Confirm the order on the chain first", { state: term?.escrowOrder?.state });
    // the supplier has no account: the row names the link through which it came
    const record = { orderId: link.orderId, kind: "TRACKING" as const, documentSha256: null, trackingNumber, note, recordedBy: link.id, at: new Date() };
    const proofHash = proofHashOf(record);
    const row = await tx.deliveryProof.create({ data: { storeId: link.storeId, ...record, manifestVersion: 1, proofHash } });
    await recordAudit(tx, { storeId: link.storeId, actorId: null, action: "delivery_proof.supplier", resource: "purchase_order", resourceId: link.orderId, after: { proofId: row.id, proofHash }, requestId });
    return { proofHash: `0x${proofHash}` };
  });
}
