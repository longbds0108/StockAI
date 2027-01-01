import { createHash } from "node:crypto";
import type { Db, Prisma } from "@stockai/db";
import { parseEventLogs, type Address, type Hex } from "viem";
import { vaultAbi } from "./abi";
import type { VaultAction } from "./calls";
import { assertChain, checkVault, readOrder, readVaultState, type ChainClient, type VaultState } from "./client";
import { CHAIN_ID } from "./constants";
import { ENDED, OPERATION_OPEN } from "./states";
import { findTransaction, verifyAction } from "./verify";

/**
 * Indexer: copies what the chain says into the database. Used by the payment worker on a schedule and by the web app
 * right after a signature. Both may run at once: events are unique, the checkpoint moves only from the block it was
 * read at, and a copy is never replaced by one from an older block.
 * It only reads the chain. It never decides that something was paid because a transaction hash exists.
 */

export const FUND_JOB = "chain.fund_order";
/** blocks per eth_getLogs request; public RPCs refuse wide ranges */
const CHUNK = 5_000n;
/** a wallet operation nobody has seen for this long is put before a person */
export const UNSEEN_AFTER_MS = 60 * 60 * 1000;

type Tx = Prisma.TransactionClient;
type VaultRow = Prisma.ChainVaultGetPayload<object>;
type OperationRow = Prisma.ChainOperationGetPayload<object>;

const jsonArgs = (args: unknown) =>
  JSON.parse(JSON.stringify(args ?? {}, (_k, v) => (typeof v === "bigint" ? v.toString() : typeof v === "string" && v.startsWith("0x") ? v.toLowerCase() : v))) as Prisma.InputJsonObject;
/** createMany, not create: the payment worker may add to the audit log but not read it, and create asks for the row back. */
const audit = (tx: Tx, storeId: string, action: string, resource: string, resourceId: string, after: Record<string, unknown>) =>
  tx.auditEvent.createMany({ data: { storeId, actorType: "SYSTEM", action, resource, resourceId, afterHash: createHash("sha256").update(JSON.stringify(after, Object.keys(after).sort())).digest("hex") } });

/** Reads new events up to the head, then the vault and its open orders at that same block. */
export async function syncVault(db: Db, client: ChainClient, vaultId: string, opts: { maxChunks?: number; chunk?: bigint } = {}) {
  await assertChain(client);
  const chunk = opts.chunk ?? CHUNK;
  const head = await client.getBlockNumber();
  let vault = await db.chainVault.findUniqueOrThrow({ where: { id: vaultId } });
  let added = 0;
  const times = new Map<bigint, Date>();
  for (let i = 0; i < (opts.maxChunks ?? 20) && vault.nextBlock <= head; i++) {
    const from = vault.nextBlock;
    const to = from + chunk - 1n < head ? from + chunk - 1n : head;
    const logs = parseEventLogs({ abi: vaultAbi, logs: await client.getLogs({ address: vault.address as Address, fromBlock: from, toBlock: to }), strict: true });
    for (const b of new Set(logs.map((l) => l.blockNumber))) if (!times.has(b)) times.set(b, new Date(Number((await client.getBlock({ blockNumber: b })).timestamp) * 1000));
    const moved = await db.$transaction(async (tx) => {
      // the checkpoint and the events go in together: a crash in between repeats the range, it never skips it
      const { count } = await tx.chainVault.updateMany({ where: { id: vault.id, nextBlock: from }, data: { nextBlock: to + 1n } });
      if (count !== 1) return false;
      const res = await tx.chainEvent.createMany({
        skipDuplicates: true,
        data: logs.map((l) => ({
          storeId: vault.storeId, vaultId: vault.id, chainId: CHAIN_ID, txHash: l.transactionHash.toLowerCase(), logIndex: l.logIndex, blockNumber: l.blockNumber, blockTime: times.get(l.blockNumber)!,
          eventName: l.eventName, chainOrderId: "id" in l.args ? (l.args.id as string).toLowerCase() : null, args: jsonArgs(l.args),
        })),
      });
      added += res.count;
      return true;
    });
    vault = await db.chainVault.findUniqueOrThrow({ where: { id: vaultId } });
    if (!moved) continue; // another process read this range; go on from where it stopped
  }
  const caughtUp = vault.nextBlock > head;
  // while far behind, the copy would be newer than the stored events; wait until both match
  if (caughtUp) await refreshState(db, client, vault, head);
  return { added, head, caughtUp, behind: caughtUp ? 0n : head - vault.nextBlock + 1n };
}

async function refreshState(db: Db, client: ChainClient, vault: VaultRow, block: bigint) {
  const address = vault.address as Address;
  const terms = await db.escrowTerm.findMany({ where: { vaultId: vault.id, OR: [{ escrowOrder: { is: null } }, { escrowOrder: { is: { state: { notIn: [...ENDED] } } } }] }, include: { supplierWallet: { select: { address: true } } } });
  const wallets = await db.supplierWallet.findMany({ where: { storeId: vault.storeId }, select: { id: true, address: true, allowedOnChain: true } });
  const state = await readVaultState(client, address, block);
  const orders: { t: (typeof terms)[number]; o: Awaited<ReturnType<typeof readOrder>> }[] = [];
  for (const t of terms) orders.push({ t, o: await readOrder(client, address, t.chainOrderId as Hex, block) });
  const allowed: { w: (typeof wallets)[number]; on: boolean }[] = [];
  for (const w of wallets) allowed.push({ w, on: (await client.readContract({ address, abi: vaultAbi, functionName: "suppliers", args: [w.address as Address], blockNumber: block }))[0] });

  await db.$transaction(async (tx) => {
    const { count } = await tx.chainVault.updateMany({
      where: { id: vault.id, OR: [{ syncedBlock: null }, { syncedBlock: { lte: block } }] },
      data: { state: state satisfies Prisma.InputJsonObject, syncedBlock: block, syncedAt: new Date(), executor: state.executor },
    });
    if (count !== 1) return; // someone already stored a newer block
    for (const { t, o } of orders) {
      if (o.state === "None") continue;
      // the id contains a secret salt, so this can only differ if our own row or the contract is wrong: do not copy it
      if (o.amount !== t.paymentAmountUnits || o.termsHash.toLowerCase() !== t.termsHash || o.supplier !== t.supplierWallet.address.toLowerCase()) continue;
      const data = { state: o.state, amountUnits: o.amount, releasedUnits: o.released, refundedUnits: o.refunded, disputedAt: o.disputedAt ? new Date(o.disputedAt * 1000) : null, blockNumber: block };
      const before = await tx.escrowOrder.findFirst({ where: { termId: t.id } });
      if (!before) await tx.escrowOrder.create({ data: { storeId: t.storeId, orderId: t.orderId, termId: t.id, ...data } });
      else await tx.escrowOrder.update({ where: { id: before.id }, data });
      if (before?.state !== o.state) await audit(tx, t.storeId, "escrow.state", "purchase_order", t.orderId, { from: before?.state ?? null, to: o.state, block: block.toString() });
    }
    for (const { w, on } of allowed) if (w.allowedOnChain !== on) await tx.supplierWallet.update({ where: { id: w.id }, data: { allowedOnChain: on } });
  });
}

export type StoredSummary = { action: VaultAction; expected?: { owner: string; executor: string; resolver: string } };
export const actionOf = (op: { summary: unknown }): VaultAction => (op.summary as StoredSummary).action;

/** Looks up one sent operation on the chain and stores the outcome. Safe to repeat. */
export async function settleOperation(db: Db, client: ChainClient, operationId: string, factory: Address): Promise<OperationRow> {
  const op = await db.chainOperation.findUniqueOrThrow({ where: { id: operationId }, include: { vault: true } });
  // not seen yet, or refused on the way: it can still turn up on the chain, so it is looked up again
  const timedOut = op.state === "NEEDS_REVIEW" && ["NOT_SEEN", "REFUSED_BY_PROVIDER"].includes(op.lastError ?? "");
  if (!(OPERATION_OPEN.has(op.state) || timedOut)) return op;
  const owner = op.signer === "OWNER";
  // before "sending" nothing has left the browser; the executor's hash comes from its own provider
  if (!op.txHash && (!owner || !op.submittedAt)) return op;
  const action = actionOf(op);
  const asked = { action, signer: op.signerAddress as Address, vault: (op.vault?.address as Address) ?? null, factory: (op.vault?.factory as Address) ?? factory };
  let txHash = op.txHash as Hex | null;
  if (!txHash) {
    const others = await db.chainOperation.findMany({ where: { signerAddress: op.signerAddress, txHash: { not: null } }, select: { txHash: true }, orderBy: { createdAt: "desc" }, take: 500 });
    txHash = await findTransaction(client, { ...asked, fromBlock: await lookBack(client, op.submittedAt!), claimed: new Set(others.map((o) => o.txHash!.toLowerCase())) });
  }
  const result = await verifyAction(client, { ...asked, txHash });
  type Ending = { state: "CONFIRMED" | "FAILED" | "NEEDS_REVIEW"; txHash?: string; blockNumber?: bigint; settledAt?: Date; lastError?: string | null; vaultId?: string };
  /** `extra` writes what belongs to the result in the same transaction; what it finds there can still change the result */
  const finish = async (state: Ending["state"], more: Omit<Ending, "state">, extra?: (tx: Tx) => Promise<Partial<Ending> | void>) => {
    await db.$transaction(async (tx) => {
      const end: Ending = { state, ...more, ...(await extra?.(tx)) };
      const { count } = await tx.chainOperation.updateMany({ where: { id: op.id, state: op.state }, data: end });
      if (count === 1) await audit(tx, op.storeId, `chain.${end.state.toLowerCase()}`, "chain_operation", op.id, { kind: op.kind, state: end.state, txHash: end.txHash ?? null, error: end.lastError ?? null });
    });
    return db.chainOperation.findUniqueOrThrow({ where: { id: op.id } });
  };

  if (result.status === "PENDING") {
    if (op.state === "SUBMITTED" && Date.now() - (op.submittedAt ?? op.createdAt).getTime() > UNSEEN_AFTER_MS) return finish("NEEDS_REVIEW", { lastError: "NOT_SEEN" });
    return op;
  }
  const seen = { txHash: result.txHash.toLowerCase(), blockNumber: result.blockNumber, settledAt: new Date() };
  if (result.status !== "CONFIRMED") return finish(result.status, { ...seen, lastError: result.reason });

  if (action.kind === "CREATE_VAULT") {
    const vault = result.vault!;
    const wrong = await checkVault(client, factory, vault, action);
    if (wrong.length > 0) return finish("NEEDS_REVIEW", { ...seen, lastError: wrong.join(",") });
    return finish("CONFIRMED", { ...seen, lastError: null }, async (tx) => {
      const address = vault.toLowerCase();
      // the page and the payment worker may both be here: the second insert waits for the first and then adds nothing. An
      // error for the duplicate would end the whole transaction.
      await tx.chainVault.createMany({
        skipDuplicates: true,
        data: [{
          storeId: op.storeId, chainId: CHAIN_ID, address, factory: factory.toLowerCase(), owner: action.owner.toLowerCase(), executor: action.executor.toLowerCase(), resolver: action.resolver.toLowerCase(),
          deploymentTx: result.txHash.toLowerCase(), deployBlock: result.blockNumber, nextBlock: result.blockNumber,
        }],
      });
      const own = await tx.chainVault.findUnique({ where: { storeId: op.storeId } });
      if (own?.chainId === CHAIN_ID && own.address === address) return { vaultId: own.id };
      return { state: "NEEDS_REVIEW", lastError: own ? "STORE_HAS_ANOTHER_VAULT" : "VAULT_OF_ANOTHER_STORE" };
    });
  }
  return finish("CONFIRMED", { ...seen, lastError: null }, async (tx) => {
    // the owner's signature is on the chain: only now may the executor be asked to fund this order
    if (action.kind === "AUTHORIZE_ORDER" && op.termId) await tx.outboxJob.createMany({ skipDuplicates: true, data: [{ storeId: op.storeId, type: FUND_JOB, aggregateId: op.termId, dedupeKey: `${FUND_JOB}:${op.termId}` }] });
  });
}

/** Block to start searching from: a little before the operation was sent. Arc makes roughly two blocks a second. */
async function lookBack(client: ChainClient, since: Date): Promise<bigint> {
  const head = await client.getBlockNumber();
  const seconds = Math.max(0, Math.ceil((Date.now() - since.getTime()) / 1000));
  const back = BigInt(Math.min(seconds * 4 + 200, 9_000));
  return head > back ? head - back : 0n;
}

export type Difference = { kind: string; orderNumber?: string; stored?: string; onChain?: string };
/**
 * Compares the vault on the chain with the database and with its own events. Reports, never repairs (ADR-006 section 5).
 */
export async function reconcileVault(db: Db, client: ChainClient, vaultId: string): Promise<{ block: bigint; differences: Difference[] }> {
  const vault = await db.chainVault.findUniqueOrThrow({ where: { id: vaultId } });
  const address = vault.address as Address;
  const differences: Difference[] = (await checkVault(client, vault.factory as Address, address, { owner: vault.owner, executor: vault.executor, resolver: vault.resolver })).map((kind) => ({ kind }));
  if (!vault.syncedBlock) return { block: 0n, differences: [...differences, { kind: "NOT_SYNCED" }] };
  const block = vault.syncedBlock;
  const now = await readVaultState(client, address, block);
  const stored = vault.state as unknown as VaultState;
  for (const k of ["free", "locked", "spentToday", "spentPeriod"] as const) if (stored[k] !== now[k]) differences.push({ kind: `STATE_${k}`, stored: stored[k], onChain: now[k] });
  if (BigInt(now.balance) < BigInt(now.free) + BigInt(now.locked)) differences.push({ kind: "BALANCE_BELOW_LEDGER", stored: (BigInt(now.free) + BigInt(now.locked)).toString(), onChain: now.balance });

  // what the events add up to must equal what the contract holds
  const events = await db.chainEvent.findMany({ where: { vaultId, blockNumber: { lte: block } }, select: { eventName: true, args: true, chainOrderId: true } });
  let held = 0n;
  for (const e of events) {
    const a = e.args as Record<string, string>;
    if (e.eventName === "Deposited") held += BigInt(a.amount!);
    else if (e.eventName === "Withdrawn" || e.eventName === "OrderSettled") held -= BigInt(a.amount!);
    else if (e.eventName === "OrderPartiallySettled") held -= BigInt(a.released!);
  }
  if (held !== BigInt(now.free) + BigInt(now.locked)) differences.push({ kind: "EVENTS_SUM", stored: held.toString(), onChain: (BigInt(now.free) + BigInt(now.locked)).toString() });

  const terms = await db.escrowTerm.findMany({ where: { vaultId }, include: { escrowOrder: true, supplierWallet: { select: { address: true } } } });
  for (const t of terms) {
    const o = await readOrder(client, address, t.chainOrderId as Hex, block);
    const here = t.escrowOrder?.state ?? "None";
    if (o.state !== here) differences.push({ kind: "ORDER_STATE", orderNumber: t.orderNumber, stored: here, onChain: o.state });
    if (o.state !== "None" && (o.amount !== t.paymentAmountUnits || o.termsHash.toLowerCase() !== t.termsHash || o.supplier !== t.supplierWallet.address.toLowerCase())) differences.push({ kind: "ORDER_TERMS", orderNumber: t.orderNumber });
  }
  const known = new Set(terms.map((t) => t.chainOrderId));
  for (const id of new Set(events.flatMap((e) => (e.eventName === "OrderAuthorized" && e.chainOrderId ? [e.chainOrderId] : [])))) if (!known.has(id)) differences.push({ kind: "UNKNOWN_ORDER", onChain: id });
  return { block, differences };
}
