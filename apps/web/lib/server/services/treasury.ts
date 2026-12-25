import { randomBytes } from "node:crypto";
import {
  buildCalls, CEILINGS, chainOrderId, CHAIN_ID, explorerAddress, explorerTx, MAX_ORDER_LIFE_S, MIN_STAGE_S, readProposal, readUsdc, termsHash, USDC_DECIMALS, vaultAbi, factoryAbi,
  type VaultAction, type VaultState,
} from "@stockai/chain";
import { reconcileVault, settleOperation, syncVault } from "@stockai/chain/db";
import type { Prisma } from "@stockai/db";
import { isUniqueViolation } from "@stockai/db";
import { AppError, DEFAULT_CURRENCY } from "@stockai/shared";
import { BaseError, decodeErrorResult, type Address, type Hex } from "viem";
import { z } from "zod";
import { chainConfig, onChain, requireChainConfig } from "../chain/config";
import { OPERATION_OPEN } from "../chain/states";
import { recoveryOwners } from "../circle/modular";
import { getDb } from "../db";
import { hashObject } from "../hash";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { hitRateLimit } from "../rate-limit";
import { recordAudit } from "./audit";
import { AUTHORIZABLE, latestTerm, operationOut, termIsLive } from "./escrow";
import { contentOf, loadOrder } from "./orders";
import { withStoreLock } from "./procurement-common";
import { contentHash } from "../procurement/state";

/**
 * The store's vault on Arc Testnet (ADR-006). StockAI prepares, the owner's passkey signs in the browser, and the
 * server then reads the result from the chain. The server has no key: nothing here can move money.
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
  const db = getDb();
  const [store, wallet, vault] = await Promise.all([
    db.store.findUniqueOrThrow({ where: { id: access.storeId }, select: { mode: true } }),
    db.chainWalletRef.findUnique({ where: { storeId_role: { storeId: access.storeId, role: "OWNER" } } }),
    db.chainVault.findUnique({ where: { storeId: access.storeId } }),
  ]);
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

type Built = { action: VaultAction; termId?: string; orderId?: string; vaultAddress: string | null; skipSimulation?: number };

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

  const built = await build(access, input, { owner, config, vault: vault && { id: vault.id, address: vault.address as Address, executor: vault.executor }, recovery: wallet });
  const target = { vault: built.vaultAddress, factory: config.factory };
  const calls = buildCalls(target, built.action);
  // an approve and the deposit that uses it cannot be tried separately: the balance was checked instead
  await simulate(owner, built.action.kind === "DEPOSIT" ? calls.slice(0, 1) : calls);

  const summary = { action: built.action } satisfies Prisma.InputJsonObject;
  try {
    return await getDb().$transaction(async (tx) => {
      const same = { storeId: access.storeId, kind: input.kind, orderId: built.orderId ?? null };
      // an earlier request that was never sent makes room; the browser asks before it sends, so it cannot come back
      await tx.chainOperation.updateMany({ where: { ...same, state: { in: ["CREATED", "SIGNING"] } }, data: { state: "CANCELED", lastError: "REPLACED", settledAt: new Date() } });
      const attempt = 1 + (await tx.chainOperation.count({ where: same }));
      const op = await tx.chainOperation.create({
        data: { ...same, vaultId: vault?.id ?? null, termId: built.termId ?? null, signer: "OWNER", signerAddress: owner.toLowerCase(), calls, summary, payloadHash: hashObject({ chainId: CHAIN_ID, signer: owner.toLowerCase(), calls }), attempt, createdBy: access.userId },
        include: { order: { select: { number: true } } },
      });
      await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "chain.prepare", resource: "chain_operation", resourceId: op.id, after: { kind: op.kind, payloadHash: op.payloadHash }, requestId });
      return { operation: operationOut(op, config.rpcUrl), target };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("OPERATION_OPEN", "An earlier request of this kind is still being checked on the chain");
    throw e;
  }
}

async function build(
  access: StoreAccess,
  input: z.output<typeof prepareSchema>,
  s: { owner: Address; config: NonNullable<ReturnType<typeof chainConfig>>; vault: { id: string; address: Address; executor: string } | null; recovery: { recoveryAddress: string | null; recoveryTestedAt: Date | null } },
): Promise<Built> {
  if (input.kind === "CREATE_VAULT") return { action: { kind: "CREATE_VAULT", owner: s.owner, executor: s.config.executor, resolver: s.config.resolver }, vaultAddress: null };
  const vault = s.vault!;
  const at = { vaultAddress: vault.address };
  const refused = (reason: string) => new AppError("CHAIN_REFUSED", "The contract would refuse this", { reason });
  switch (input.kind) {
    case "DEPOSIT": {
      const amount = BigInt(input.amountMinor);
      if (amount <= 0n) throw refused("InvalidAmount");
      // no deposit before the recovery key works: whoever loses the passkey would lose the money (ADR-006 section 4.4)
      if (!s.recovery.recoveryAddress || !s.recovery.recoveryTestedAt) throw new AppError("RECOVERY_REQUIRED", "Set up and try out wallet recovery before the first deposit");
      const [owners, balance] = await onChain((c) => Promise.all([recoveryOwners(c, s.owner), readUsdc(c, s.owner)]));
      if (!owners.addresses.includes(s.recovery.recoveryAddress.toLowerCase())) throw new AppError("RECOVERY_REQUIRED", "The recovery key is no longer an owner of this wallet");
      if (balance < amount) throw refused("InsufficientAvailable");
      return { ...at, action: { kind: "DEPOSIT", amount: input.amountMinor } };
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
      // switching wallets is one operation: the old address never stays allowed beside the new one
      return { ...at, action: { kind: "SET_SUPPLIER", supplier: w.address, allowed: true, ...(old ? { replaces: old.address } : {}) } };
    }
    case "AUTHORIZE_ORDER": return authorize(access, input, vault, s.owner);
    default: return { ...at, ...(await orderAction(access, input, vault.address)) };
  }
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

const HASH = /^0x[0-9a-f]{64}$/;
/**
 * The browser reports each step before it takes it: the hash before the passkey signs, and "sending" before anything
 * leaves the device. If a report is refused, the browser stops, so a canceled request can never be sent later.
 */
export async function advanceOperation(access: StoreAccess, id: string, input: { step: unknown; userOpHash?: unknown }, requestId?: string) {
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
  const hash = typeof input.userOpHash === "string" ? input.userOpHash.toLowerCase() : "";
  switch (input.step) {
    case "sign":
      if (!HASH.test(hash)) throw new AppError("VALIDATION_FAILED", "The operation hash is missing", [{ path: "userOpHash", message: "Required" }]);
      try {
        await move(["CREATED"], { state: "SIGNING", userOpHash: hash });
      } catch (e) {
        if (isUniqueViolation(e)) throw new AppError("OPERATION_STATE", "This operation hash was already used");
        throw e;
      }
      break;
    case "send": await move(["SIGNING"], { state: "SUBMITTED", submittedAt: new Date() }); break;
    // Circle did not take it. It stays under review, because only the chain can tell for sure
    case "refused": await move(["SUBMITTED"], { state: "NEEDS_REVIEW", lastError: "REFUSED_BY_PROVIDER" }); break;
    case "cancel": await move(["CREATED", "SIGNING"], { state: "CANCELED", settledAt: new Date() }); break;
    // only a person can give up on an operation whose outcome is unclear; the contract still refuses doubles
    case "dismiss": await move(["NEEDS_REVIEW"], { state: "FAILED", settledAt: new Date() }); break;
    default: throw new AppError("VALIDATION_FAILED", "Unknown step", [{ path: "step", message: "sign, send, refused, cancel or dismiss" }]);
  }
  return operationOut(await loadOperation(access, id), requireChainConfig().rpcUrl);
}

/** Looks the operation up on the chain, then copies the vault. The browser's word is never enough. */
export async function checkOperation(access: StoreAccess, id: string) {
  requireManage(access);
  const op = await loadOperation(access, id);
  const config = requireChainConfig();
  if (await hitRateLimit(`chain-check:${access.storeId}`, 240, 10 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many requests");
  if (OPERATION_OPEN.has(op.state) || op.state === "NEEDS_REVIEW") {
    await onChain((c) => settleOperation(getDb(), c, op.id, config.factory));
    const vault = await getDb().chainVault.findUnique({ where: { storeId: access.storeId }, select: { id: true } });
    if (vault) await onChain((c) => syncVault(getDb(), c, vault.id, { maxChunks: 3 }));
  }
  return operationOut(await loadOperation(access, id), config.rpcUrl);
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
export async function getTreasury(access: StoreAccess) {
  if (!hasPermission(access, "treasury.read")) throw new AppError("FORBIDDEN", "You do not have permission for this action");
  const db = getDb();
  const config = chainConfig();
  const { vault, wallet } = await storeSetup(access);
  const [operations, wallets, heartbeat] = await Promise.all([
    db.chainOperation.findMany({ where: { storeId: access.storeId }, orderBy: { createdAt: "desc" }, take: 20, include: { order: { select: { number: true } } } }),
    db.supplierWallet.findMany({ where: { storeId: access.storeId }, orderBy: { createdAt: "asc" }, include: { supplier: { select: { id: true, name: true, status: true } } } }),
    db.workerHeartbeat.findFirst({ where: { jobs: "payments", stoppedAt: null }, orderBy: { lastSeenAt: "desc" } }),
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
    ceilings: { maxOrderMinor: CEILINGS.maxOrder.toString(), maxDailyMinor: CEILINGS.maxDaily.toString(), maxPeriodMinor: CEILINGS.maxPeriod.toString(), maxLockedMinor: CEILINGS.maxLocked.toString() },
    wallet: wallet && {
      address: wallet.address, credentialId: wallet.credentialId, explorerUrl: explorerAddress(wallet.address, rpc),
      recovery: { address: wallet.recoveryAddress, registeredAt: wallet.recoveryRegisteredAt?.toISOString() ?? null, testedAt: wallet.recoveryTestedAt?.toISOString() ?? null },
    },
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
export type ChainEventDto = Awaited<ReturnType<typeof listChainEvents>>["items"][number];

/** Live balance of the owner's wallet, or null when the chain does not answer. */
export async function ownerWalletBalance(address: string): Promise<string | null> {
  try {
    return (await onChain((c) => readUsdc(c, address as Address))).toString();
  } catch {
    return null;
  }
}
