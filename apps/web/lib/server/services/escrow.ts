import { explorerAddress, explorerTx, RESOLVER_PERIOD_S, type ActionKind } from "@stockai/chain";
import { actionOf } from "@stockai/chain/db";
import type { Prisma } from "@stockai/db";
import { AppError } from "@stockai/shared";
import { chainConfig } from "../chain/config";
import { ENDED, HOLDS_ESCROW } from "../chain/states";
import { getDb } from "../db";
import { hasPermission, type StoreAccess } from "../permissions/access";
import type { Tx } from "./procurement-common";

/** The escrow of one order, read from the copy the indexer keeps. Nothing here talks to the chain or changes it. */

/** orders the owner may pay for: the supplier has agreed, and the order is not closed or canceled */
export const AUTHORIZABLE = ["SUPPLIER_CONFIRMED", "AWAITING_DELIVERY", "PARTIALLY_RECEIVED", "RECEIVED", "NEEDS_REVIEW"];

/** The newest escrow attempt of an order, with its last known state on the chain. */
export function latestTerm(tx: Tx | ReturnType<typeof getDb>, storeId: string, id: string) {
  return tx.escrowTerm.findFirst({ where: { storeId, orderId: id }, orderBy: [{ orderRevision: "desc" }, { attempt: "desc" }], include: { escrowOrder: true, supplierWallet: true, operations: { orderBy: { createdAt: "desc" } } } });
}
type Term = NonNullable<Awaited<ReturnType<typeof latestTerm>>>;
/** Could money of this attempt be, or still become, locked? An authorization that was sent counts until its end is known. */
export const termIsLive = (t: Pick<Term, "escrowOrder" | "operations"> | null): boolean =>
  t !== null && (t.escrowOrder ? !ENDED.has(t.escrowOrder.state) : t.operations.some((o) => o.kind === "AUTHORIZE_ORDER" && ["SUBMITTED", "CONFIRMED", "NEEDS_REVIEW"].includes(o.state)));

type OpRow = Prisma.ChainOperationGetPayload<{ include: { order: { select: { number: true } } } }>;
export function operationOut(o: OpRow, rpcUrl: string) {
  return {
    id: o.id, kind: o.kind as ActionKind, signer: o.signer as "OWNER" | "EXECUTOR", state: o.state, attempt: o.attempt, action: actionOf(o), calls: o.calls as { to: string; data: string }[], payloadHash: o.payloadHash,
    orderId: o.orderId, orderNumber: o.order?.number ?? null, userOpHash: o.userOpHash, txHash: o.txHash, explorerUrl: o.txHash ? explorerTx(o.txHash, rpcUrl) : null, error: o.lastError,
    createdAt: o.createdAt.toISOString(), settledAt: o.settledAt?.toISOString() ?? null,
  };
}
export type OperationDto = ReturnType<typeof operationOut>;

/** The payment side of one order in an Arc Testnet store. Null elsewhere. */
export async function escrowOf(access: StoreAccess, id: string, tx?: Tx) {
  const db = tx ?? getDb();
  const [store, term, vault] = [
    await db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { mode: true } }),
    await latestTerm(db, access.storeId, id),
    await db.chainVault.findUnique({ where: { storeId: access.storeId }, select: { id: true, address: true, syncedAt: true, state: true } }),
  ];
  if (store.mode !== "ARC_TESTNET") return null;
  const config = chainConfig();
  const rpc = config?.rpcUrl ?? "";
  const order = await db.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { supplierId: true, status: true } });
  const wallet = term?.supplierWallet ?? (await db.supplierWallet.findFirst({ where: { storeId: access.storeId, supplierId: order.supplierId, status: "VERIFIED" }, orderBy: [{ allowedOnChain: "desc" }, { createdAt: "desc" }] }));
  const operations = await db.chainOperation.findMany({ where: { storeId: access.storeId, orderId: id }, orderBy: { createdAt: "desc" }, take: 20, include: { order: { select: { number: true } } } });
  const events = term ? await db.chainEvent.findMany({ where: { storeId: access.storeId, chainOrderId: term.chainOrderId }, orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }] }) : [];
  const live = termIsLive(term);
  const e = term?.escrowOrder ?? null;
  // the supplier's own wish to cancel; the chain is asked again before the owner signs
  const wish = events.findLast((v) => v.eventName === "CancelProposed")?.args as { by?: string; expiry?: string } | undefined;
  const cancelWanted = Boolean(e && HOLDS_ESCROW.has(e.state) && e.state !== "Disputed" && wish?.by?.toLowerCase() === term?.supplierWallet.address.toLowerCase() && Number(wish?.expiry) * 1000 > Date.now());
  return {
    configured: config !== null,
    local: config?.local ?? false,
    canManage: hasPermission(access, "treasury.manage"),
    vault: vault && { address: vault.address, syncedAt: vault.syncedAt?.toISOString() ?? null, frozen: (vault.state as { frozen?: boolean } | null)?.frozen ?? false },
    supplierWallet: wallet && { id: wallet.id, address: wallet.address, status: wallet.status, allowed: wallet.allowedOnChain, explorerUrl: explorerAddress(wallet.address, rpc) },
    /** the owner can freeze new terms now */
    canAuthorize: AUTHORIZABLE.includes(order.status) && !live && !["Settled", "PartiallySettled"].includes(e?.state ?? ""),
    live,
    /** the supplier proposed to cancel and the money would come back */
    cancelWanted,
    terms: term && {
      amountMinor: term.paymentAmountUnits.toString(), chainOrderId: term.chainOrderId, termsHash: term.termsHash, attempt: term.attempt, authorizationExpiry: term.authorizationExpiry.toISOString(),
      confirmationDeadline: term.confirmationDeadline.toISOString(), shippingDeadline: term.shippingDeadline.toISOString(), inspectionDeadline: term.inspectionDeadline.toISOString(),
    },
    state: e && {
      name: e.state, releasedMinor: e.releasedUnits.toString(), refundedMinor: e.refundedUnits.toString(), disputedAt: e.disputedAt?.toISOString() ?? null, block: e.blockNumber.toString(),
      settlementFrom: e.disputedAt ? new Date(e.disputedAt.getTime() + RESOLVER_PERIOD_S * 1000).toISOString() : null,
    },
    operations: operations.map((o) => operationOut(o, rpc)),
    evidence: events.map((v) => ({ id: v.id, name: v.eventName, at: v.blockTime.toISOString(), block: v.blockNumber.toString(), txHash: v.txHash, explorerUrl: explorerTx(v.txHash, rpc) })),
  };
}
export type EscrowDto = NonNullable<Awaited<ReturnType<typeof escrowOf>>>;

/** Cancelling is refused while money of the order is, or could become, locked in the vault. */
export async function assertNoLiveEscrow(tx: Tx, storeId: string, id: string) {
  if (termIsLive(await latestTerm(tx, storeId, id))) throw new AppError("ESCROW_OPEN", "Revoke the authorization or end the escrow on the chain first");
}

/** Closing an order of an Arc store: paid on the chain, or nothing usable arrived and nothing is locked. */
export async function assertEscrowSettled(tx: Tx, storeId: string, o: { id: string; lines: { qtyReceived: number }[] }) {
  const term = await latestTerm(tx, storeId, o.id);
  if (termIsLive(term)) throw new AppError("ESCROW_OPEN", "The escrow of this order is still open on the chain", { state: term?.escrowOrder?.state });
  const paid = ["Settled", "PartiallySettled"].includes(term?.escrowOrder?.state ?? "");
  if (!paid && o.lines.some((l) => l.qtyReceived > 0)) throw new AppError("ORDER_NOT_SETTLED", "Goods were received but not paid through the vault", { reason: "NOT_PAID" });
}


/** Every order whose payment was ever authorized, newest first. */
export async function listEscrows(access: StoreAccess) {
  if (!hasPermission(access, "order.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const rows = await getDb().escrowOrder.findMany({ where: { storeId: access.storeId }, orderBy: { blockNumber: "desc" }, take: 100, include: { term: { select: { orderId: true, orderNumber: true, paymentAmountUnits: true, attempt: true } } } });
  return rows.map((e) => ({ id: e.id, orderId: e.term.orderId, orderNumber: e.term.orderNumber, attempt: e.term.attempt, amountMinor: e.term.paymentAmountUnits.toString(), state: e.state, releasedMinor: e.releasedUnits.toString(), refundedMinor: e.refundedUnits.toString() }));
}
