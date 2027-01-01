import { randomBytes } from "node:crypto";
import {
  buildCalls, chainOrderId, CHAIN_ID, explorerAddress, explorerTx, MAX_ORDER_LIFE_S, MIN_STAGE_S, NO_CEILING, readCeilings, readProposal, readUsdc, termsHash, USDC, USDC_DECIMALS, vaultAbi, factoryAbi,
  type VaultAction, type VaultState,
} from "@stockai/chain";
import { reconcileVault, settleOperation, syncVault } from "@stockai/chain/db";
import type { Prisma } from "@stockai/db";
import { isUniqueViolation } from "@stockai/db";
import { AppError, DEFAULT_CURRENCY } from "@stockai/shared";
import { BaseError, decodeErrorResult, erc20Abi, type Address, type Hex } from "viem";
import { z } from "zod";
import { chainConfig, onChain, requireChainConfig } from "../chain/config";
import { OPERATION_OPEN } from "../chain/states";
import { CIRCLE_ENDED_BADLY, lookUpCall, requestCall } from "../circle/user-wallets";
import { getDb } from "../db";
import { hashObject } from "../hash";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { ownerWalletRecord, storeRecord, vaultRecord } from "../store-records";
import { hitRateLimit } from "../rate-limit";
import { recordAudit } from "./audit";
import { AUTHORIZABLE, latestTerm, operationOut, termIsLive, type OperationDto } from "./escrow";
import { contentOf, loadOrder } from "./orders";
import { withStoreLock } from "./procurement-common";
import { contentHash } from "../procurement/state";

/**
 * The store's vault on Arc Testnet (ADR-006). StockAI prepares one call, the owner confirms it in Circle's window, and
 * the server then reads the result from the chain. The server has no key: nothing here can move money by itself.
 */

const minor = z.string().regex(/^\d{1,15}$/);
const orderId = z.uuid();
/** The closed list of what can be prepared. Addresses never come from the request; the server fills them in. */
export const prepareSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("CREATE_VAULT") }),
  z.object({ kind: z.literal("DEPOSIT"), amountMinor: minor }),
  z.object({ kind: z.literal("WITHDRAW"), amountMinor: minor }),
  z.object({ kind: z.literal("SET_POLICY"), maxOrderMinor: minor, maxDailyMinor: minor, maxPeriodMinor: minor, maxLockedMinor: minor }),
  z.object({ kind: z.literal("SET_SUPPLIER"), supplierWalletId: z.uuid(), allowed: z.boolean(), confirmedByPhone: z.boolean().optional() }),
  z.object({ kind: z.literal("SET_EXECUTOR") }),
  z.object({ kind: z.literal("FREEZE") }),
  z.object({ kind: z.literal("UNFREEZE") }),
  z.object({ kind: z.literal("AUTHORIZE_ORDER"), orderId, confirmHours: z.number().int().min(1).max(336).default(48), inspectionDays: z.number().int().min(1).max(30).default(3) }),
  z.object({ kind: z.literal("REVOKE_ORDER"), orderId }),
  z.object({ kind: z.literal("ACCEPT_RECEIPT"), orderId }),
  z.object({ kind: z.literal("OPEN_DISPUTE"), orderId }),
  z.object({ kind: z.literal("ESCALATE_OVERDUE"), orderId }),
  z.object({ kind: z.literal("REFUND_EXPIRED"), orderId }),
  z.object({ kind: z.literal("PROPOSE_CANCEL"), orderId }),
  z.object({ kind: z.literal("ACCEPT_CANCEL"), orderId }),
  z.object({ kind: z.literal("PROPOSE_SETTLEMENT"), orderId, supplierAmountMinor: minor }),
]);
export type PrepareInput = z.input<typeof prepareSchema>;

const PROPOSAL_LIFE_S = 7 * 86_400;
const AUTHORIZATION_LIFE_S = 24 * 3600;
function requireManage(access: StoreAccess) {
  if (!hasPermission(access, "treasury.manage")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
}

async function storeSetup(access: StoreAccess) {
  const [store, wallet, vault] = await Promise.all([storeRecord(access.storeId), ownerWalletRecord(access.storeId), vaultRecord(access.storeId)]);
  if (store.mode !== "ARC_TESTNET") throw new AppError("ARC_ONLY", "This exists only for Arc Testnet stores");
  return { wallet, vault };
}

/** What the contract itself would answer. Turns a refusal into the contract's own error name before anyone signs. */
async function simulate(owner: Address, calls: { to: Address; data: Hex }[]) {
  await onChain(async (client) => {
    for (const c of calls) {
      try {
        await client.call({ account: owner, to: c.to, data: c.data });
      } catch (e) {
        const raw = revertData(e);
        if (raw === null) throw e;
        throw new AppError("CHAIN_REFUSED", "The contract would refuse this", { reason: errorOf(raw) });
      }
    }
  });
}
/** The bytes a contract reverted with; "0x" when it gave none; null when the call failed for another reason (no answer). */
function revertData(e: unknown): Hex | null {
  if (!(e instanceof BaseError)) return null;
  const withData = e.walk((x) => /^0x[0-9a-fA-F]{8,}$/.test(String((x as { data?: unknown }).data))) as { data: Hex } | null;
  if (withData) return withData.data;
  return e.walk((x) => (x as Error).name === "ExecutionRevertedError") ? "0x" : null;
}
function errorOf(data: Hex): string {
  for (const abi of [vaultAbi, factoryAbi]) {
    try {
      return decodeErrorResult({ abi, data }).errorName;
    } catch {
      /* not one of ours */
    }
  }
  return "Unknown";
}

/**
 * The wallet pays the network fee itself, in the same USDC. Asking first gives a clear answer instead of a request that
 * Circle accepts and the network never takes. An estimate with room to spare; the wallet pays only what is used.
 */
async function assertFee(owner: Address, call: { to: Address; data: Hex }, spends: bigint) {
  const [balance, gas, price] = await onChain((c) => Promise.all([c.getBalance({ address: owner }), c.estimateGas({ account: owner, to: call.to, data: call.data }), c.getGasPrice()]));
  // the balance has 18 decimals here; the amount that leaves with the call has 6
  if (balance < spends * 10n ** 12n + (gas * price * 3n) / 2n) throw new AppError("WALLET_FEE", "The wallet has too little test USDC for the network fee");
}

/** `more`: this is the first of two calls; once it is confirmed, the same request prepares the second one. */
type Built = { action: VaultAction; termId?: string; orderId?: string; vaultAddress: string | null; more?: boolean };

export async function prepareOperation(access: StoreAccess, request: PrepareInput, requestId?: string) {
  requireManage(access);
  const input = prepareSchema.parse(request);
  const config = requireChainConfig();
  if (await hitRateLimit(`chain-prepare:${access.storeId}`, 60, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many requests");
  const { wallet, vault } = await storeSetup(access);
  if (!wallet) throw new AppError("VAULT_REQUIRED", "Create the owner wallet first");
  const owner = wallet.address as Address;
  if (input.kind === "CREATE_VAULT" ? vault : !vault) throw new AppError(vault ? "VAULT_EXISTS" : "VAULT_REQUIRED", vault ? "This store already has a vault" : "Create the vault first");
  if (vault && vault.owner !== owner.toLowerCase()) throw new AppError("VAULT_EXISTS", "The vault belongs to another wallet");

  const built = await build(access, input, { owner, config, vault: vault && { id: vault.id, address: vault.address as Address, executor: vault.executor } });
  const target = { vault: built.vaultAddress, factory: config.factory };
  const calls = buildCalls(target, built.action);
  await simulate(owner, calls);
  await assertFee(owner, calls[0]!, built.action.kind === "DEPOSIT" ? BigInt(built.action.amount) : 0n);

  const summary = { action: built.action } satisfies Prisma.InputJsonObject;
  try {
    return await getDb().$transaction(async (tx) => {
      const same = { storeId: access.storeId, kind: built.action.kind, orderId: built.orderId ?? null };
      // an earlier request that was never sent makes room; the browser asks before it sends, so it cannot come back
      await tx.chainOperation.updateMany({ where: { ...same, state: { in: ["CREATED", "SIGNING"] } }, data: { state: "CANCELED", lastError: "REPLACED", settledAt: new Date() } });
      const attempt = 1 + (await tx.chainOperation.count({ where: same }));
      const op = await tx.chainOperation.create({
        data: { ...same, vaultId: vault?.id ?? null, termId: built.termId ?? null, signer: "OWNER", signerAddress: owner.toLowerCase(), calls, summary, payloadHash: hashObject({ chainId: CHAIN_ID, signer: owner.toLowerCase(), calls }), attempt, createdBy: access.userId },
        include: { order: { select: { number: true } } },
      });
      await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "chain.prepare", resource: "chain_operation", resourceId: op.id, after: { kind: op.kind, payloadHash: op.payloadHash }, requestId });
      return { operation: operationOut(op, config.rpcUrl), target, more: built.more ?? false };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("OPERATION_OPEN", "An earlier request of this kind is still being checked on the chain");
    throw e;
  }
}

async function build(
  access: StoreAccess,
  input: z.output<typeof prepareSchema>,
  s: { owner: Address; config: NonNullable<ReturnType<typeof chainConfig>>; vault: { id: string; address: Address; executor: string } | null },
): Promise<Built> {
  if (input.kind === "CREATE_VAULT") return { action: { kind: "CREATE_VAULT", owner: s.owner, executor: s.config.executor, resolver: s.config.resolver }, vaultAddress: null };
  const vault = s.vault!;
  const at = { vaultAddress: vault.address };
  const refused = (reason: string) => new AppError("CHAIN_REFUSED", "The contract would refuse this", { reason });
  switch (input.kind) {
    case "DEPOSIT": {
      const amount = BigInt(input.amountMinor);
      if (amount <= 0n) throw refused("InvalidAmount");
      if ((await onChain((c) => readUsdc(c, s.owner))) < amount) throw refused("InsufficientAvailable");
      // first the permission for exactly this amount, then the deposit that uses it up
      const allowed = await allowance(access.storeId, s.owner, vault.address, amount);
      return allowed === amount ? { ...at, action: { kind: "DEPOSIT", amount: amount.toString() } } : { ...at, more: true, action: { kind: "APPROVE_DEPOSIT", amount: amount.toString() } };
    }
    case "WITHDRAW": return { ...at, action: { kind: "WITHDRAW", amount: input.amountMinor } };
    case "SET_POLICY": return { ...at, action: { kind: "SET_POLICY", maxOrder: input.maxOrderMinor, maxDaily: input.maxDailyMinor, maxPeriod: input.maxPeriodMinor, maxLocked: input.maxLockedMinor } };
    case "SET_EXECUTOR": return { ...at, action: { kind: "SET_EXECUTOR", executor: s.config.executor } };
    case "FREEZE":
    case "UNFREEZE": return { ...at, action: { kind: input.kind } };
    case "SET_SUPPLIER": {
      const w = await getDb().supplierWallet.findFirst({ where: { id: input.supplierWalletId, storeId: access.storeId } });
      if (!w) throw new AppError("NOT_FOUND", "Wallet not found");
      if (!input.allowed) return { ...at, action: { kind: "SET_SUPPLIER", supplier: w.address, allowed: false } };
      if (w.status !== "VERIFIED") throw new AppError("SUPPLIER_WALLET_REQUIRED", "The supplier has not proved this wallet yet");
      if (!input.confirmedByPhone) throw new AppError("VALIDATION_FAILED", "Confirm the address with the supplier by phone first", [{ path: "confirmedByPhone", message: "Required" }]);
      const old = await getDb().supplierWallet.findFirst({ where: { storeId: access.storeId, supplierId: w.supplierId, allowedOnChain: true, id: { not: w.id } } });
      // the old address goes first: it never stays allowed beside the new one
      if (old) return { ...at, more: true, action: { kind: "SET_SUPPLIER", supplier: old.address, allowed: false } };
      return { ...at, action: { kind: "SET_SUPPLIER", supplier: w.address, allowed: true } };
    }
    case "AUTHORIZE_ORDER": return authorize(access, input, vault, s.owner);
    default: return { ...at, ...(await orderAction(access, input, vault.address)) };
  }
}

/** What the vault may take from the wallet now. Right after an approval another server of the RPC may still lag behind. */
async function allowance(storeId: string, owner: Address, vault: Address, wanted: bigint): Promise<bigint> {
  const read = () => onChain((c) => c.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [owner, vault] }));
  const now = await read();
  if (now === wanted) return now;
  const last = await getDb().chainOperation.findFirst({ where: { storeId, state: "CONFIRMED", kind: { in: ["APPROVE_DEPOSIT", "DEPOSIT"] }, settledAt: { gt: new Date(Date.now() - 60_000) } }, orderBy: { settledAt: "desc" }, select: { kind: true, summary: true } });
  if (last?.kind !== "APPROVE_DEPOSIT" || (last.summary as { action: { amount: string } }).action.amount !== wanted.toString()) return now;
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 800));
    const again = await read();
    if (again === wanted) return again;
  }
  return now;
}

/** Freezes the terms of an approved order. The owner signs their hash; a changed order needs new terms. */
async function authorize(access: StoreAccess, input: { orderId: string; confirmHours: number; inspectionDays: number }, vault: { id: string; address: Address }, owner: Address): Promise<Built> {
  const now = await onChain(async (c) => Number((await c.getBlock()).timestamp));
  return withStoreLock(access.storeId, async (tx) => {
    const o = await loadOrder(tx, access.storeId, input.orderId);
    if (!AUTHORIZABLE.includes(o.status)) throw new AppError("INVALID_TRANSITION", "The supplier has to confirm the approved order first", { status: o.status });
    if (o.currency !== DEFAULT_CURRENCY) throw new AppError("USDC_ONLY", "Only an order priced in USDC can be paid");
    const hash = contentHash(contentOf(o));
    if (o.approvedHash !== hash) throw new AppError("APPROVAL_STALE", "The order changed after it was approved");
    const before = await latestTerm(tx, access.storeId, o.id);
    if (termIsLive(before)) throw new AppError("ESCROW_OPEN", "This order already has an escrow");
    if (before?.escrowOrder && ["Settled", "PartiallySettled"].includes(before.escrowOrder.state)) throw new AppError("ESCROW_OPEN", "This order is already paid");
    const wallet = await tx.supplierWallet.findFirst({ where: { storeId: access.storeId, supplierId: o.supplierId, status: "VERIFIED", allowedOnChain: true } });
    if (!wallet) throw new AppError("SUPPLIER_WALLET_REQUIRED", "The supplier needs a proved wallet that the vault allows");
    const confirmDeadline = now + input.confirmHours * 3600;
    const authExpiry = Math.min(now + AUTHORIZATION_LIFE_S, confirmDeadline);
    const shipDeadline = Math.max(Math.floor(o.expectedDeliveryDate.getTime() / 1000) + 86_400, confirmDeadline + MIN_STAGE_S);
    const inspectionDeadline = Math.max(Math.floor(o.deliveryDeadline.getTime() / 1000), shipDeadline) + input.inspectionDays * 86_400;
    if (inspectionDeadline > now + MAX_ORDER_LIFE_S) throw new AppError("CHAIN_REFUSED", "The contract would refuse this", { reason: "InvalidDeadline" });
    const attempt = (before && before.orderRevision === o.revision ? before.attempt : 0) + 1;
    const salt: Hex = `0x${randomBytes(32).toString("hex")}`;
    const id = chainOrderId(vault.address, o.id, o.revision * 1000 + attempt, salt);
    const supplier = wallet.address as Address;
    const terms = termsHash({ vault: vault.address, buyer: owner, supplier, orderNumber: o.number, revision: o.revision, contentHash: hash, amount: o.totalMinor, authExpiry: BigInt(authExpiry), confirmDeadline: BigInt(confirmDeadline), shipDeadline: BigInt(shipDeadline), inspectionDeadline: BigInt(inspectionDeadline), salt });
    const date = (s: number) => new Date(s * 1000);
    const row = await tx.escrowTerm.create({
      data: {
        storeId: access.storeId, orderId: o.id, orderNumber: o.number, orderRevision: o.revision, contentHash: hash, buyerWallet: owner, supplierWalletId: wallet.id, paymentAsset: "USDC", paymentDecimals: USDC_DECIMALS, chainId: CHAIN_ID,
        paymentAmountUnits: o.totalMinor, vaultId: vault.id, chainOrderId: id, salt, termsHash: terms, attempt, authorizationExpiry: date(authExpiry), confirmationDeadline: date(confirmDeadline), shippingDeadline: date(shipDeadline), inspectionDeadline: date(inspectionDeadline), createdBy: access.userId,
      },
    });
    return { vaultAddress: vault.address, termId: row.id, orderId: o.id, action: { kind: "AUTHORIZE_ORDER", id, supplier, amount: o.totalMinor.toString(), termsHash: terms, authExpiry, confirmDeadline, shipDeadline, inspectionDeadline } };
  });
}

/**
 * An open dispute stops the full payment, also before it is on the chain. From then on the contract itself refuses
 * (`Disputed` has no way to `acceptReceipt`); until then only this check knows about it.
 */
async function assertNoOpenDispute(storeId: string, orderId: string) {
  if ((await getDb().dispute.count({ where: { storeId, orderId, status: "OPEN" } })) > 0) throw new AppError("DISPUTE_OPEN", "This order has an open dispute");
}

type OrderInput = Extract<z.output<typeof prepareSchema>, { orderId: string }>;
async function orderAction(access: StoreAccess, input: Exclude<OrderInput, { kind: "AUTHORIZE_ORDER" }>, vault: Address): Promise<Omit<Built, "vaultAddress">> {
  const db = getDb();
  await loadOrder(db, access.storeId, input.orderId);
  const term = await latestTerm(db, access.storeId, input.orderId);
  if (!term) throw new AppError("NOT_FOUND", "This order has no escrow");
  const id = term.chainOrderId;
  const ref = { termId: term.id, orderId: input.orderId };
  const money = { supplier: term.supplierWallet.address, amount: term.paymentAmountUnits.toString() };
  const expiry = async () => (await onChain(async (c) => Number((await c.getBlock()).timestamp))) + PROPOSAL_LIFE_S;
  switch (input.kind) {
    case "ACCEPT_RECEIPT": {
      // the money goes to the supplier for good: the goods must have been counted in first
      const receipts = await db.receipt.count({ where: { storeId: access.storeId, orderId: input.orderId } });
      if (receipts === 0) throw new AppError("INVALID_TRANSITION", "Record what was received before paying the supplier");
      await assertNoOpenDispute(access.storeId, input.orderId);
      return { ...ref, action: { kind: "ACCEPT_RECEIPT", id, ...money } };
    }
    case "OPEN_DISPUTE": {
      const d = await db.dispute.findFirst({ where: { storeId: access.storeId, orderId: input.orderId, status: "OPEN" }, select: { evidenceHash: true } });
      if (!d?.evidenceHash) throw new AppError("DISPUTE_NOT_OPEN", "Describe the problem in StockAI first");
      return { ...ref, action: { kind: "OPEN_DISPUTE", id, evidenceHash: `0x${d.evidenceHash}` } };
    }
    case "PROPOSE_CANCEL": return { ...ref, action: { kind: "PROPOSE_CANCEL", id, expiry: await expiry() } };
    case "ACCEPT_CANCEL": {
      const p = await onChain((c) => readProposal(c, vault, id as Hex));
      if (p?.kind !== "CANCEL") throw new AppError("CHAIN_REFUSED", "The contract would refuse this", { reason: "ProposalMismatch" });
      return { ...ref, action: { kind: "ACCEPT_CANCEL", id, nonce: p.nonce } };
    }
    case "PROPOSE_SETTLEMENT": return { ...ref, action: { kind: "PROPOSE_SETTLEMENT", id, supplierAmount: input.supplierAmountMinor, expiry: await expiry() } };
    default: return { ...ref, action: { kind: input.kind, id } };
  }
}

/* ---------------- the life of one operation ---------------- */

async function loadOperation(access: StoreAccess, id: string) {
  if (!isUuid(id)) throw new AppError("NOT_FOUND", "Operation not found");
  const op = await getDb().chainOperation.findFirst({ where: { id, storeId: access.storeId }, include: { order: { select: { number: true } } } });
  if (!op) throw new AppError("NOT_FOUND", "Operation not found");
  return op;
}

type Row = Awaited<ReturnType<typeof loadOperation>>;
/**
 * Asks Circle where the call of an operation is. The answer is only a pointer to a transaction: whether the action
 * happened is read from the chain. Without the owner's token, or without an answer, nothing changes.
 */
async function askCircle(op: Row, userToken: string | null) {
  if (!userToken || !op.circleChallengeId || op.txHash) return null;
  const seen = await lookUpCall(userToken, op.circleChallengeId, op.id).catch((e: unknown) => {
    if (e instanceof AppError) return null;
    throw e;
  });
  if (seen?.transactionId) {
    await getDb().chainOperation.updateMany({ where: { id: op.id, txHash: null, state: { in: ["SUBMITTED", "NEEDS_REVIEW"] } }, data: { circleTxId: seen.transactionId, providerState: seen.state, ...(seen.txHash ? { txHash: seen.txHash } : {}) } });
  }
  return seen;
}

type Extra = { requestId?: string; userToken?: string | null };
/**
 * The browser reports each step before it takes it: "sign" makes Circle prepare the confirmation, and "send" is said
 * before Circle's window opens, because a confirmed call leaves at once. If a report is refused, the browser stops, so
 * a canceled request can never be confirmed later.
 */
export async function advanceOperation(access: StoreAccess, id: string, input: { step: unknown }, { requestId, userToken = null }: Extra = {}): Promise<OperationDto & { challengeId?: string }> {
  requireManage(access);
  const op = await loadOperation(access, id);
  if (op.signer !== "OWNER") throw new AppError("FORBIDDEN", "Only operations of the owner wallet can be changed here");
  const move = async (from: string[], data: Prisma.ChainOperationUpdateManyMutationInput) => {
    await getDb().$transaction(async (tx) => {
      const { count } = await tx.chainOperation.updateMany({ where: { id: op.id, storeId: access.storeId, state: { in: from } }, data });
      if (count !== 1) throw new AppError("OPERATION_STATE", "This request was replaced or has already ended", { state: op.state });
      await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: `chain.${String(input.step)}`, resource: "chain_operation", resourceId: op.id, after: { kind: op.kind, state: data.state }, requestId });
    });
  };
  // a dispute may have been opened after the payment was prepared: asked again before Circle is, and before its window opens
  if (op.kind === "ACCEPT_RECEIPT" && op.orderId && (input.step === "sign" || input.step === "send")) await assertNoOpenDispute(access.storeId, op.orderId);
  switch (input.step) {
    case "sign": {
      if (!userToken) throw new AppError("WALLET_SESSION_EXPIRED", "Open the wallet with a code first");
      const wallet = await getDb().ownerWallet.findUnique({ where: { storeId: access.storeId } });
      if (wallet?.address !== op.signerAddress) throw new AppError("OPERATION_STATE", "This request was made for another wallet");
      await move(["CREATED"], { state: "SIGNING" });
      const [call] = op.calls as { to: string; data: string }[];
      try {
        const challengeId = await requestCall(userToken, { walletId: wallet.circleWalletId, to: call!.to, data: call!.data, operationId: op.id });
        await getDb().chainOperation.update({ where: { id: op.id }, data: { circleChallengeId: challengeId } });
        return { ...operationOut(await loadOperation(access, id), requireChainConfig().rpcUrl), challengeId };
      } catch (e) {
        // nobody has been asked to confirm anything yet, so this request simply ends
        await getDb().chainOperation.updateMany({ where: { id: op.id, state: "SIGNING" }, data: { state: "CANCELED", lastError: "REFUSED_BY_PROVIDER", settledAt: new Date() } });
        throw e;
      }
    }
    case "send": await move(["SIGNING"], { state: "SUBMITTED", submittedAt: new Date() }); break;
    // the window closed without a yes. Circle knows whether anything was confirmed; if it cannot say, a person looks at it
    case "refused": {
      if (op.state !== "SUBMITTED") throw new AppError("OPERATION_STATE", "This request was replaced or has already ended", { state: op.state });
      const seen = await askCircle(op, userToken);
      if (!seen) await move(["SUBMITTED"], { state: "NEEDS_REVIEW", lastError: "REFUSED_BY_PROVIDER" });
      else if (!seen.transactionId && ["PENDING", "EXPIRED", "FAILED"].includes(seen.challenge)) await move(["SUBMITTED"], { state: "CANCELED", lastError: "NOT_APPROVED", settledAt: new Date() });
      break;
    }
    case "cancel": await move(["CREATED", "SIGNING"], { state: "CANCELED", settledAt: new Date() }); break;
    // only a person can give up on an operation whose outcome is unclear; the contract still refuses doubles
    case "dismiss": await move(["NEEDS_REVIEW"], { state: "FAILED", settledAt: new Date() }); break;
    default: throw new AppError("VALIDATION_FAILED", "Unknown step", [{ path: "step", message: "sign, send, refused, cancel or dismiss" }]);
  }
  return operationOut(await loadOperation(access, id), requireChainConfig().rpcUrl);
}

/** Looks the operation up on the chain, then copies the vault. The browser's word is never enough. */
export async function checkOperation(access: StoreAccess, id: string, userToken: string | null = null): Promise<CheckedOperation> {
  requireManage(access);
  let op = await loadOperation(access, id);
  const config = requireChainConfig();
  if (await hitRateLimit(`chain-check:${access.storeId}`, 240, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many requests");
  if (OPERATION_OPEN.has(op.state) || op.state === "NEEDS_REVIEW") {
    const seen = await askCircle(op, userToken);
    // Circle gave up before anything reached the network: there is no transaction to wait for
    if (seen?.state && !seen.txHash && CIRCLE_ENDED_BADLY.includes(seen.state)) {
      await getDb().chainOperation.updateMany({ where: { id: op.id, txHash: null, state: { in: ["SUBMITTED", "NEEDS_REVIEW"] } }, data: { state: "FAILED", lastError: "REFUSED_BY_PROVIDER", settledAt: new Date() } });
      return { ...operationOut(await loadOperation(access, id), config.rpcUrl), vaultBehind: false };
    }
    const failed = await onChain((c) => settleOperation(getDb(), c, id, config.factory)).then(() => null, (e: unknown) => ({ e }));
    op = await loadOperation(access, id);
    // the payment worker may have found the result in the meantime: then our own failed look does not matter
    if (failed && op.state !== "CONFIRMED") throw failed.e;
    if (op.state !== "CONFIRMED") {
      const vault = await getDb().chainVault.findUnique({ where: { storeId: access.storeId }, select: { id: true } });
      if (vault) await onChain((c) => syncVault(getDb(), c, vault.id, { maxChunks: 3 }));
    }
  }
  return { ...operationOut(op, config.rpcUrl), vaultBehind: op.state === "CONFIRMED" && !(await copyVaultUpTo(access.storeId, op.blockNumber!)) };
}
/** `vaultBehind`: the action is done, but the figures of the vault and its orders in the database are from before it. */
export type CheckedOperation = OperationDto & { vaultBehind: boolean };

/** the answer "done" does not wait longer than this for the new figures; the payment worker copies them as well */
const COPY_WAIT_MS = 6_000;
/**
 * The result of an operation and the vault's new figures are stored one after the other, and the payment worker may be
 * between the two. Reads the chain only if the copy is missing or older than this block. Never throws for the chain: a
 * late copy takes nothing away from what is already confirmed.
 */
async function copyVaultUpTo(storeId: string, block: bigint): Promise<boolean> {
  const read = () => getDb().chainVault.findUnique({ where: { storeId }, select: { id: true, syncedBlock: true } });
  const upToDate = (v: Awaited<ReturnType<typeof read>>) => v === null || (v.syncedBlock !== null && v.syncedBlock >= block);
  const vault = await read();
  if (upToDate(vault)) return true;
  let timer: NodeJS.Timeout | undefined;
  const copy = onChain((c) => syncVault(getDb(), c, vault!.id, { maxChunks: 3 })).catch(() => undefined); // onChain has logged it
  await Promise.race([copy, new Promise((r) => { timer = setTimeout(r, COPY_WAIT_MS); })]);
  clearTimeout(timer);
  return upToDate(await read());
}

/** The newest confirmed operation that the stored figures do not contain yet, for the one who may ask for them again. */
export async function operationAheadOfVault(access: StoreAccess): Promise<string | null> {
  if (!hasPermission(access, "treasury.manage")) return null;
  const vault = await vaultRecord(access.storeId);
  if (!vault) return null;
  const op = await getDb().chainOperation.findFirst({
    where: { storeId: access.storeId, state: "CONFIRMED", ...(vault.syncedBlock === null ? {} : { blockNumber: { gt: vault.syncedBlock } }) }, orderBy: { blockNumber: "desc" }, select: { id: true },
  });
  return op?.id ?? null;
}

/** Reads the chain now: open operations of this store, new events and balances. */
export async function syncTreasury(access: StoreAccess) {
  if (!hasPermission(access, "order.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const config = requireChainConfig();
  const { vault } = await storeSetup(access);
  if (await hitRateLimit(`chain-sync:${access.storeId}`, 60, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many requests");
  const open = await getDb().chainOperation.findMany({ where: { storeId: access.storeId, state: { in: ["SUBMITTED", "NEEDS_REVIEW"] } }, select: { id: true }, take: 10 });
  await onChain(async (c) => {
    for (const o of open) await settleOperation(getDb(), c, o.id, config.factory);
  });
  const row = vault ?? (await getDb().chainVault.findUnique({ where: { storeId: access.storeId } }));
  if (!row) return { synced: false };
  const r = await onChain((c) => syncVault(getDb(), c, row.id, { maxChunks: 5 }));
  return { synced: r.caughtUp, block: r.head.toString() };
}

/** Compares vault, events and database. It reports differences and changes nothing. */
export async function reconcileTreasury(access: StoreAccess) {
  if (!hasPermission(access, "treasury.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  requireChainConfig();
  const { vault } = await storeSetup(access);
  if (!vault) throw new AppError("VAULT_REQUIRED", "Create the vault first");
  if (await hitRateLimit(`chain-reconcile:${access.storeId}`, 20, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many requests");
  const r = await onChain(async (c) => {
    await syncVault(getDb(), c, vault.id, { maxChunks: 5 });
    return reconcileVault(getDb(), c, vault.id);
  });
  return { block: r.block.toString(), differences: r.differences };
}

/* ---------------- reads ---------------- */

const DAY = 86_400;
/** The treasury page, from the stored copy. Amounts are test USDC with 6 decimals. */
type LimitFigures = { maxOrderMinor: string; maxDailyMinor: string; maxPeriodMinor: string; maxLockedMinor: string };
const ceilings = new Map<string, LimitFigures | null>();
/**
 * What the owner's limits cannot go above, for a vault from before ADR-010; null when there is nothing of that kind to
 * say. They never change, so each vault is asked once. Without an answer the page says nothing about them: the call is
 * simulated before anyone signs, and the vault itself refuses.
 */
async function ceilingsOf(vault: Address): Promise<LimitFigures | null> {
  const known = ceilings.get(vault);
  if (known !== undefined) return known;
  const c = await onChain((client) => readCeilings(client, vault)).catch(() => undefined);
  if (!c) return null;
  const out = c.maxOrder >= NO_CEILING ? null : { maxOrderMinor: c.maxOrder.toString(), maxDailyMinor: c.maxDaily.toString(), maxPeriodMinor: c.maxPeriod.toString(), maxLockedMinor: c.maxLocked.toString() };
  ceilings.set(vault, out);
  return out;
}

export async function getTreasury(access: StoreAccess) {
  if (!hasPermission(access, "treasury.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const db = getDb();
  const config = chainConfig();
  const { vault, wallet } = await storeSetup(access);
  const [operations, wallets, heartbeat, limits] = await Promise.all([
    db.chainOperation.findMany({ where: { storeId: access.storeId }, orderBy: { createdAt: "desc" }, take: 20, include: { order: { select: { number: true } } } }),
    db.supplierWallet.findMany({ where: { storeId: access.storeId }, orderBy: { createdAt: "asc" }, include: { supplier: { select: { id: true, name: true, status: true } } } }),
    db.workerHeartbeat.findFirst({ where: { jobs: "payments", stoppedAt: null }, orderBy: { lastSeenAt: "desc" } }),
    vault && config ? ceilingsOf(vault.address as Address) : null,
  ]);
  const s = vault?.state as unknown as VaultState | null;
  const rpc = config?.rpcUrl ?? "";
  const window = s && {
    // the spending counters belong to the windows of the last read; in a newer window they start at zero again
    dayStart: new Date(s.day * DAY * 1000).toISOString(), dayEnd: new Date((s.day + 1) * DAY * 1000).toISOString(),
    periodStart: new Date(s.period * 30 * DAY * 1000).toISOString(), periodEnd: new Date((s.period + 1) * 30 * DAY * 1000).toISOString(),
  };
  return {
    configured: config !== null,
    local: config?.local ?? false,
    config: config && { factory: config.factory, executor: config.executor, resolver: config.resolver, rpcUrl: config.local ? config.rpcUrl : null },
    ceilings: limits,
    wallet: wallet && { address: wallet.address, explorerUrl: explorerAddress(wallet.address, rpc) },
    vault: vault && {
      address: vault.address, explorerUrl: explorerAddress(vault.address, rpc), owner: vault.owner, resolver: vault.resolver, deploymentTx: vault.deploymentTx, syncedAt: vault.syncedAt?.toISOString() ?? null, syncedBlock: vault.syncedBlock?.toString() ?? null,
      state: s && { freeMinor: s.free, lockedMinor: s.locked, spentTodayMinor: s.spentToday, spentPeriodMinor: s.spentPeriod, maxOrderMinor: s.maxOrder, maxDailyMinor: s.maxDaily, maxPeriodMinor: s.maxPeriod, maxLockedMinor: s.maxLocked, frozen: s.frozen, ...window! },
      executor: { address: vault.executor, current: config ? vault.executor === config.executor.toLowerCase() : null, workerSeenAt: heartbeat?.lastSeenAt.toISOString() ?? null, workerOnline: heartbeat ? Date.now() - heartbeat.lastSeenAt.getTime() < 3 * 60_000 : false },
    },
    suppliers: wallets.map((w) => ({ id: w.id, address: w.address, supplierId: w.supplier.id, supplierName: w.supplier.name, status: w.status, allowed: w.allowedOnChain })),
    operations: operations.map((o) => operationOut(o, rpc)),
  };
}
export type TreasuryDto = Awaited<ReturnType<typeof getTreasury>>;

/** Vault events for the transactions page. Every row was read from the chain. */
export async function listChainEvents(access: StoreAccess, opts: { limit?: number; before?: string } = {}) {
  if (!hasPermission(access, "treasury.read") && !hasPermission(access, "finance.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const db = getDb();
  const limit = Math.min(opts.limit ?? 50, 100);
  const rows = await db.chainEvent.findMany({ where: { storeId: access.storeId }, orderBy: [{ blockNumber: "desc" }, { logIndex: "desc" }], take: limit + 1, ...(opts.before && isUuid(opts.before) ? { cursor: { id: opts.before }, skip: 1 } : {}) });
  const page = rows.slice(0, limit);
  const terms = await db.escrowTerm.findMany({ where: { storeId: access.storeId, chainOrderId: { in: page.flatMap((r) => (r.chainOrderId ? [r.chainOrderId] : [])) } }, select: { chainOrderId: true, orderId: true, orderNumber: true, paymentAmountUnits: true } });
  const byId = new Map(terms.map((t) => [t.chainOrderId, t]));
  const rpc = chainConfig()?.rpcUrl ?? "";
  return {
    items: page.map((r) => {
      const args = r.args as Record<string, string>;
      const term = r.chainOrderId ? byId.get(r.chainOrderId) : undefined;
      return {
        id: r.id, name: r.eventName, at: r.blockTime.toISOString(), block: r.blockNumber.toString(), txHash: r.txHash, explorerUrl: explorerTx(r.txHash, rpc),
        orderId: term?.orderId ?? null, orderNumber: term?.orderNumber ?? null, amountMinor: args.amount ?? args.released ?? args.supplierAmount ?? null, refundedMinor: args.refunded ?? null,
      };
    }),
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
  };
}

/** Live balance of the owner's wallet, or null when the chain does not answer. */
export async function ownerWalletBalance(address: string): Promise<string | null> {
  try {
    return (await onChain((c) => readUsdc(c, address as Address))).toString();
  } catch {
    return null;
  }
}
