import { randomUUID } from "node:crypto";
import { erc20Abi, type Address, type Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildCalls, CEILINGS, sameCalls, USDC, vaultAbi, type VaultAction } from "@stockai/chain";
import { reconcileVault, settleOperation, syncVault } from "@stockai/chain/db";
import { drainFundJob, ExecutorRefused, fundStep, type Executor } from "@stockai/chain/fund";
import { localChainReady, startLocalChain, type LocalChain } from "@stockai/chain/testing";
import type { Db } from "@stockai/db";
import { redact } from "@stockai/shared";
import type { Actor } from "@/lib/server/auth/actor";
import { resetEnvCacheForTests } from "@/lib/server/env";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { getBudget } from "@/lib/server/services/budget";
import { openDispute, resolveDispute } from "@/lib/server/services/disputes";
import { listEscrows } from "@/lib/server/services/escrow";
import { approveOrder, cancelOrder, closeOrder, createOrder, getOrder, submitOrder } from "@/lib/server/services/orders";
import { connectOwnerWallet, sendWalletCode } from "@/lib/server/services/owner-wallet";
import { confirmQuote, createQuote, getQuote } from "@/lib/server/services/quotes";
import { receiveGoods } from "@/lib/server/services/receipts";
import { createResolverLink, recordDecision, viewCase } from "@/lib/server/services/resolver";
import { declareShipment, refreshSupplierEscrow, supplierEscrow } from "@/lib/server/services/supplier-escrow";
import { createSupplierLink, respondSupplierLink } from "@/lib/server/services/supplier-links";
import { createWalletRequest, proveWallet, viewWalletRequest } from "@/lib/server/services/supplier-wallet";
import { createSupplier } from "@/lib/server/services/suppliers";
import { advanceOperation, checkOperation, getTreasury, listChainEvents, prepareOperation, reconcileTreasury, type PrepareInput } from "@/lib/server/services/treasury";
import { circleSimulation, serveCircle, SIM_KEY, type CircleSimulation } from "./circle-sim";
import { addMemberDirect, expectCode, makeProduct, makeStore } from "./factories";
import { roleDb } from "./role-db";

// The whole payment path on a chain on this computer: real contracts, a mock USDC, and a simulation of
// Circle whose wallets really send. Nothing here is evidence of Arc Testnet.
const saved = { ...process.env };
const DAY = 86_400_000;
type Wallet = Awaited<ReturnType<LocalChain["wallet"]>>;

describe.skipIf(!localChainReady())("payments through the vault, on a local chain", () => {
  let chain: LocalChain;
  let executorWallet: Wallet, resolver: Wallet, supplierWallet: Wallet;
  let executor: Executor & { calls: number };
  let owner: Actor, access: StoreAccess, storeId: string, supplierId: string, walletAddress: Address;
  let workerDb: Db;
  const log = () => undefined;
  const deps = () => ({ db: workerDb, client: chain.client, factory: chain.factory, executor, log });

  let sim: CircleSimulation, circle: Awaited<ReturnType<typeof serveCircle>>;
  let auth: { userToken: string; encryptionKey: string };
  const ask = (id: string, step: string) => advanceOperation(access, id, { step }, { userToken: auth.userToken });
  /** Up to the moment Circle's window opens; returns what the owner is asked to confirm. */
  async function askOwner(id: string) {
    const { challengeId } = await ask(id, "sign");
    await ask(id, "send");
    return challengeId!;
  }
  /** The browser's part: rebuild, compare, report, confirm, ask the server for the outcome. Two-call actions go on by themselves. */
  async function sign(input: PrepareInput): ReturnType<typeof checkOperation> {
    const { operation, target, more } = await prepareOperation(access, input);
    expect(operation.calls).toHaveLength(1);
    expect(sameCalls(operation.calls, buildCalls(target, operation.action))).toBe(true);
    expect(await sim.confirm(await askOwner(operation.id), auth)).toBe(true);
    // without the owner's token the server has only the chain to look at
    const op = await checkOperation(access, operation.id);
    return more && op.state === "CONFIRMED" ? sign(input) : op;
  }
  const drain = async () => {
    await getDb().outboxJob.updateMany({ where: { type: "chain.fund_order", status: "PENDING" }, data: { dueAt: new Date(0) } });
    return drainFundJob(deps());
  };
  async function orderReady(price = 100_000, qty = 10) {
    const product = await makeProduct(owner, storeId, { baseUnit: "can", packSize: 1 });
    const q = await createQuote(access, { supplierId, expiresAt: new Date(Date.now() + 30 * DAY).toISOString(), shippingFeeMinor: 0, lines: [{ productId: product.id, unitPriceMinor: price, moqUnits: 1, leadDays: 2 }] });
    await confirmQuote(access, q.id, (await getQuote(access, q.id)).version);
    let o = await createOrder(access, { supplierId, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: qty }] });
    o = await submitOrder(access, o.id, o.version);
    o = await approveOrder(access, o.id, { revision: o.revision, approvedHash: o.contentHash });
    const token = (await createSupplierLink(access, o.id, {})).url.split("#")[1]!;
    await respondSupplierLink(token, { decision: "CONFIRMED" });
    return { id: o.id, token, line: o.lines[0]!.id, productId: product.id };
  }
  const funded = async (price?: number) => {
    const o = await orderReady(price);
    expect((await sign({ kind: "AUTHORIZE_ORDER", orderId: o.id })).state).toBe("CONFIRMED");
    for (let i = 0; i < 5 && (await getOrder(access, o.id)).escrow?.state?.name !== "Funded"; i++) await drain();
    const escrow = (await getOrder(access, o.id)).escrow!;
    expect(escrow.state?.name).toBe("Funded");
    return { ...o, chainId: escrow.terms!.chainOrderId };
  };
  const vault = async () => (await getDb().chainVault.findUniqueOrThrow({ where: { storeId } })).address as Address;
  const act = async (w: Wallet, action: VaultAction) => chain.send(w, await vault(), action);
  const onHand = async (productId: string) => (await getDb().inventoryBalance.findFirst({ where: { storeId, productId } }))?.onHand ?? 0;

  beforeAll(async () => {
    chain = await startLocalChain(18_546);
    sim = circleSimulation(chain);
    circle = await serveCircle(sim);
    [executorWallet, resolver, supplierWallet] = await Promise.all([chain.wallet(), chain.wallet(), chain.wallet()]);
    Object.assign(process.env, {
      ENABLE_ARC_TESTNET: "true", CIRCLE_APP_ID: randomUUID(), CIRCLE_API_KEY: SIM_KEY, CIRCLE_API_URL: circle.url, ARC_RPC_URL: chain.rpcUrl,
      ARC_FACTORY_ADDRESS: chain.factory, ARC_EXECUTOR_ADDRESS: executorWallet.account.address, ARC_RESOLVER_ADDRESS: resolver.account.address,
    });
    resetEnvCacheForTests();
    const sent = new Map<string, Hex>();
    executor = {
      address: executorWallet.account.address,
      calls: 0,
      async submit(call, key) {
        if (!sent.has(key)) {
          this.calls++;
          sent.set(key, await executorWallet.sendTransaction({ to: call.to, data: call.data, gas: 500_000n }));
        }
        return { providerId: sent.get(key)! };
      },
      lookup: async (id) => ({ state: "COMPLETE", txHash: id as Hex, ended: true, error: null }),
    };
    workerDb = await roleDb("stockai_payments");
    const s = await makeStore("Arc store");
    owner = s.owner;
    storeId = s.store.id;
    await getDb().store.update({ where: { id: storeId }, data: { mode: "ARC_TESTNET" } });
    access = await requireStoreAccess(owner, storeId, "treasury.manage");
    supplierId = (await createSupplier(access, { name: "Supplier A" })).id as string;
  }, 60_000);
  afterAll(async () => {
    chain?.stop();
    circle?.stop();
    await workerDb?.$disconnect();
    for (const k of ["ENABLE_ARC_TESTNET", "CIRCLE_APP_ID", "CIRCLE_API_KEY", "CIRCLE_API_URL", "ARC_RPC_URL", "ARC_FACTORY_ADDRESS", "ARC_EXECUTOR_ADDRESS", "ARC_RESOLVER_ADDRESS"]) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    resetEnvCacheForTests();
  });

  it("creates the vault from the owner's wallet, and deposits in two confirmed steps", async () => {
    const open = async (a = access, email = owner.email!.toLowerCase()) => {
      const c = await sendWalletCode(a, { deviceId: "device-0001" });
      return sim.verify(c.deviceToken, c.otpToken, sim.lastCode(email)!)!;
    };
    await expectCode(prepareOperation(access, { kind: "CREATE_VAULT" }), "VAULT_REQUIRED");
    auth = await open();
    const asked = await connectOwnerWallet(access, auth.userToken, { waiting: false });
    if (asked.status !== "CONFIRM") throw new Error("a new email has no wallet yet");
    await sim.confirm(asked.challengeId, auth);
    const ready = await connectOwnerWallet(access, auth.userToken, { waiting: true });
    if (ready.status !== "READY") throw new Error("no wallet");
    walletAddress = ready.wallet.address as Address;
    await expectCode(prepareOperation(access, { kind: "DEPOSIT", amountMinor: "1000000" }), "VAULT_REQUIRED");

    // the wallet pays its own fee: without money for it nothing is prepared
    await chain.admin.setBalance({ address: walletAddress, value: 0n });
    await expectCode(prepareOperation(access, { kind: "CREATE_VAULT" }), "WALLET_FEE");
    await chain.admin.setBalance({ address: walletAddress, value: 10n ** 20n });
    await chain.mint(walletAddress, 5_000_000n);

    expect(await sign({ kind: "CREATE_VAULT" })).toMatchObject({ state: "CONFIRMED", explorerUrl: null });
    await expectCode(prepareOperation(access, { kind: "CREATE_VAULT" }), "VAULT_EXISTS");
    // the vault's owner never changes: the wallet of another email cannot take its place
    const elsewhere = await makeStore("Other Arc store");
    await getDb().store.update({ where: { id: elsewhere.store.id }, data: { mode: "ARC_TESTNET" } });
    const other = await open(await requireStoreAccess(elsewhere.owner, elsewhere.store.id, "treasury.manage"), elsewhere.owner.email!.toLowerCase());
    const theirs = await connectOwnerWallet(access, other.userToken, { waiting: false });
    if (theirs.status !== "CONFIRM") throw new Error("a new email has no wallet yet");
    await sim.confirm(theirs.challengeId, other);
    await expectCode(connectOwnerWallet(access, other.userToken, { waiting: true }), "WALLET_ADDRESS_MISMATCH");

    await expectCode(prepareOperation(access, { kind: "DEPOSIT", amountMinor: "9000000" }), "CHAIN_REFUSED");
    const first = await prepareOperation(access, { kind: "DEPOSIT", amountMinor: "3500000" });
    expect(first).toMatchObject({ more: true, operation: { action: { kind: "APPROVE_DEPOSIT", amount: "3500000" } } });
    // the token of somebody else cannot confirm it, and this ends the request
    await expectCode(advanceOperation(access, first.operation.id, { step: "sign" }, { userToken: other.userToken }), "UPSTREAM_UNAVAILABLE");
    expect(await getDb().chainOperation.findUnique({ where: { id: first.operation.id } })).toMatchObject({ state: "CANCELED" });
    expect(await sign({ kind: "DEPOSIT", amountMinor: "3500000" })).toMatchObject({ state: "CONFIRMED", kind: "DEPOSIT" });
    const steps = await getDb().chainOperation.findMany({ where: { storeId, state: "CONFIRMED", kind: { in: ["APPROVE_DEPOSIT", "DEPOSIT"] } }, select: { txHash: true } });
    expect(new Set(steps.map((x) => x.txHash)).size).toBe(2);
    const left = await chain.client.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [walletAddress, await vault()] });
    expect(left).toBe(0n);
    expect((await getTreasury(access)).vault?.state).toMatchObject({ freeMinor: "3500000", lockedMinor: "0", maxOrderMinor: "0" });
    // the vault's free balance is the budget now, not a number somebody typed
    expect(await getBudget(access)).toMatchObject({ source: "VAULT", availableMinor: "3500000" });
  });

  it("refuses what the contract would refuse before anybody signs, and hides everything from other roles", async () => {
    // more for one order than for the whole day
    const over = { kind: "SET_POLICY", maxOrderMinor: "9000000", maxDailyMinor: "8000000", maxPeriodMinor: "9000000", maxLockedMinor: "9000000" } as const;
    await prepareOperation(access, over).then(() => expect.fail(), (e) => expect(e).toMatchObject({ code: "CHAIN_REFUSED", details: { reason: "InvalidPolicy" } }));
    await expect(prepareOperation(access, { kind: "FUND_ORDER", orderId: randomUUID() } as never)).rejects.toThrow();
    await expect(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "1", to: supplierWallet.account.address } as never)).resolves.toMatchObject({ operation: { action: { kind: "WITHDRAW", amount: "1" } } });
    const manager = await addMemberDirect(storeId, "MANAGER");
    await expect(requireStoreAccess(manager, storeId, "treasury.manage")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const other = await makeStore("Other");
    const foreign = await requireStoreAccess(other.owner, other.store.id, "treasury.manage");
    await expectCode(getTreasury(foreign), "ARC_ONLY");
    const op = await getDb().chainOperation.findFirstOrThrow({ where: { storeId } });
    await expectCode(advanceOperation(foreign, op.id, { step: "cancel" }, { userToken: auth.userToken }), "NOT_FOUND");
  });

  it("a replaced or canceled request can no longer be confirmed or sent", async () => {
    const a = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" })).operation;
    await expectCode(advanceOperation(access, a.id, { step: "sign" }), "WALLET_SESSION_EXPIRED");
    await ask(a.id, "sign");
    const b = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "3" })).operation;
    await expectCode(ask(a.id, "send"), "OPERATION_STATE");
    await ask(b.id, "cancel");
    await expectCode(ask(b.id, "sign"), "OPERATION_STATE");
    await expect(getDb().chainOperation.update({ where: { id: b.id }, data: { payloadHash: "0".repeat(64) } })).rejects.toThrow(/cannot change/);
  });

  it("while a sent request has no known outcome, a second one of its kind is refused", async () => {
    const a = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" })).operation;
    await askOwner(a.id);
    expect((await checkOperation(access, a.id)).state).toBe("SUBMITTED");
    await expectCode(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" }), "OPERATION_OPEN");
    // nobody has seen it for an hour: a person decides, StockAI does not guess
    await getDb().chainOperation.update({ where: { id: a.id }, data: { submittedAt: new Date(Date.now() - 2 * 3600_000) } });
    expect(await checkOperation(access, a.id)).toMatchObject({ state: "NEEDS_REVIEW", error: "NOT_SEEN" });
    await expectCode(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" }), "OPERATION_OPEN");
    await ask(a.id, "dismiss");
    expect((await sign({ kind: "WITHDRAW", amountMinor: "500000" })).state).toBe("CONFIRMED");
  });

  it("the window was closed: Circle says whether anything was confirmed, and the chain still has the last word", async () => {
    const withdraw = async () => (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "1000" })).operation;
    const a = await withdraw();
    await expectCode(ask(a.id, "refused"), "OPERATION_STATE"); // nothing was asked yet
    await askOwner(a.id);
    expect(await ask(a.id, "refused")).toMatchObject({ state: "CANCELED", error: "NOT_APPROVED", txHash: null });

    // nobody can ask Circle, because the wallet is closed: a person has to look, and nothing new starts meanwhile
    const b = await withdraw();
    const challenge = await askOwner(b.id);
    expect(await advanceOperation(access, b.id, { step: "refused" })).toMatchObject({ state: "NEEDS_REVIEW", error: "REFUSED_BY_PROVIDER" });
    await expectCode(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "1000" }), "OPERATION_OPEN");
    // it was confirmed after all
    await sim.confirm(challenge, auth);
    expect((await checkOperation(access, b.id)).state).toBe("CONFIRMED");

    // confirmed, and the answer got lost: it stays open and is found
    const c = await withdraw();
    await sim.confirm(await askOwner(c.id), auth);
    expect(await ask(c.id, "refused")).toMatchObject({ state: "SUBMITTED", txHash: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
    expect((await checkOperation(access, c.id)).state).toBe("CONFIRMED");
    await sign({ kind: "DEPOSIT", amountMinor: "2000" });
  });

  it("two equal requests are proved by two different transactions", async () => {
    const seen = [];
    for (let i = 0; i < 2; i++) seen.push((await sign({ kind: "WITHDRAW", amountMinor: "7" })).txHash);
    expect(new Set(seen).size).toBe(2);
    const third = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "7" })).operation;
    await askOwner(third.id);
    expect((await checkOperation(access, third.id)).state).toBe("SUBMITTED"); // the two earlier ones do not count
    await ask(third.id, "refused");
    await sign({ kind: "DEPOSIT", amountMinor: "14" });
  });

  it("Circle's word alone never confirms, and a call that fails on the chain is reported as failed", async () => {
    // Circle gives up before sending: nothing to wait for
    const a = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "5" })).operation;
    sim.failBeforeSending(await askOwner(a.id));
    expect(await checkOperation(access, a.id, auth.userToken)).toMatchObject({ state: "FAILED", error: "REFUSED_BY_PROVIDER", txHash: null });

    // prepared while there was enough, sent after the money was gone: Circle calls it complete, the chain says reverted
    const free = BigInt((await getTreasury(access)).vault!.state!.freeMinor);
    const b = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: free.toString() })).operation;
    const challenge = await askOwner(b.id);
    await getDb().chainOperation.update({ where: { id: b.id }, data: { state: "NEEDS_REVIEW", lastError: "NOT_SEEN" } });
    await chain.admin.impersonateAccount({ address: walletAddress });
    const [call] = buildCalls({ vault: await vault(), factory: chain.factory }, { kind: "WITHDRAW", amount: "1" });
    const gone = await chain.admin.request({ method: "eth_sendTransaction", params: [{ from: walletAddress, to: call!.to, data: call!.data }] } as never);
    await chain.client.waitForTransactionReceipt({ hash: gone as Hex });
    await sim.confirm(challenge, auth);
    expect(await checkOperation(access, b.id, auth.userToken)).toMatchObject({ state: "FAILED", error: "REVERTED" });
    await sign({ kind: "DEPOSIT", amountMinor: "1" });
  });

  it("the supplier proves the payout wallet with a signature through a one-time link", async () => {
    const token = async () => (await createWalletRequest(access, supplierId)).url.split("#")[1]!;
    const first = await token();
    const address = supplierWallet.account.address;
    const text = async (t: string) => (await viewWalletRequest({ token: t, address })).message!;
    const signature = await supplierWallet.signMessage({ message: await text(first) });
    const second = await token(); // replaces the first
    await expectCode(proveWallet({ token: first, address, signature }), "LINK_REVOKED");
    // a signature for another link, another signer, and a reserved address
    await expectCode(proveWallet({ token: second, address, signature }), "SIGNATURE_INVALID");
    await expectCode(proveWallet({ token: second, address, signature: await resolver.signMessage({ message: await text(second) }) }), "SIGNATURE_INVALID");
    // the resolver is told before signing, and refused after it as well
    const reserved = resolver.account.address;
    await expectCode(viewWalletRequest({ token: second, address: reserved }), "WALLET_ROLE_TAKEN");
    const own = (await text(second)).replace(address, reserved);
    expect(own).toContain(reserved);
    await expectCode(proveWallet({ token: second, address: reserved, signature: await resolver.signMessage({ message: own }) }), "WALLET_ROLE_TAKEN");
    // an owner's wallet is nobody's business until the person proves it is theirs
    expect((await viewWalletRequest({ token: second, address: walletAddress })).message).toContain("Wallet: ");
    await getDb().supplierWalletRequest.updateMany({ where: { storeId, usedAt: null, revokedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expectCode(proveWallet({ token: second, address, signature: await supplierWallet.signMessage({ message: "x" }) }), "LINK_EXPIRED");
    const third = await token();
    await proveWallet({ token: third, address, signature: await supplierWallet.signMessage({ message: await text(third) }) });
    await expectCode(viewWalletRequest({ token: third }), "LINK_REVOKED");

    const w = (await getTreasury(access)).suppliers[0]!;
    expect(w).toMatchObject({ status: "VERIFIED", allowed: false });
    await expectCode(prepareOperation(access, { kind: "SET_SUPPLIER", supplierWalletId: w.id, allowed: true }), "VALIDATION_FAILED");
    expect((await sign({ kind: "SET_SUPPLIER", supplierWalletId: w.id, allowed: true, confirmedByPhone: true })).state).toBe("CONFIRMED");
    expect((await getTreasury(access)).suppliers[0]!.allowed).toBe(true);
  });

  it("pays one order from the authorization to the release, and stock moves once", async () => {
    const o = await orderReady();
    // with every limit at zero nothing can be authorized
    await expectCode(prepareOperation(access, { kind: "AUTHORIZE_ORDER", orderId: o.id }), "CHAIN_REFUSED");
    await sign({ kind: "SET_POLICY", maxOrderMinor: CEILINGS.maxOrder.toString(), maxDailyMinor: CEILINGS.maxDaily.toString(), maxPeriodMinor: CEILINGS.maxPeriod.toString(), maxLockedMinor: CEILINGS.maxLocked.toString() });
    expect((await getTreasury(access)).ceilings).toBeNull(); // nothing above the owner's own limits
    expect((await sign({ kind: "AUTHORIZE_ORDER", orderId: o.id })).state).toBe("CONFIRMED");
    await expectCode(prepareOperation(access, { kind: "AUTHORIZE_ORDER", orderId: o.id }), "ESCROW_OPEN");
    await expectCode(cancelOrder(access, o.id, "changed my mind", (await getOrder(access, o.id)).version), "ESCROW_OPEN");

    // the executor funds it once, however often the step is repeated
    const term = (await getDb().escrowTerm.findFirstOrThrow({ where: { orderId: o.id }, orderBy: { attempt: "desc" } })).id;
    const before = executor.calls;
    // after a new factory the vault is still paid through the one that made it, but never through an unknown one
    const newer = { ...deps(), factory: USDC as Address };
    expect(await fundStep({ ...newer, earlierFactories: [] }, term)).toEqual({ result: "failed", reason: "NOT_FROM_FACTORY" });
    expect(executor.calls).toBe(before);
    expect(await fundStep({ ...newer, earlierFactories: [chain.factory.toLowerCase()] }, term)).toMatchObject({ result: "wait" });
    expect(await fundStep(deps(), term)).toEqual({ result: "done" });
    expect(await fundStep(deps(), term)).toEqual({ result: "done" });
    expect(await drain()).toBe(true);
    expect(executor.calls - before).toBe(1);
    let e = (await getOrder(access, o.id)).escrow!;
    expect(e.state).toMatchObject({ name: "Funded", releasedMinor: "0" });
    expect(await getBudget(access)).toMatchObject({ commitmentsMinor: "0", availableMinor: "2000000" });
    expect(await onHand(o.productId)).toBe(0); // paying never changes stock

    await act(supplierWallet, { kind: "CONFIRM_ORDER", id: e.terms!.chainOrderId });
    expect((await refreshSupplierEscrow(o.token))?.state).toBe("Confirmed");
    const { proofHash } = await declareShipment(o.token, { trackingNumber: "VN123456" });
    await act(supplierWallet, { kind: "MARK_SHIPPED", id: e.terms!.chainOrderId, proofHash });
    expect((await refreshSupplierEscrow(o.token))?.state).toBe("Shipped");

    // the goods come first, then the money
    await expectCode(prepareOperation(access, { kind: "ACCEPT_RECEIPT", orderId: o.id }), "INVALID_TRANSITION");
    await receiveGoods(access, o.id, { deliveryRef: "DN-1", lines: [{ orderLineId: o.line, qtyGood: 10 }] });
    expect(await onHand(o.productId)).toBe(10);
    await expectCode(closeOrder(access, o.id, null), "ESCROW_OPEN");
    const paid = await chain.client.getBalance({ address: supplierWallet.account.address });
    expect((await sign({ kind: "ACCEPT_RECEIPT", orderId: o.id })).state).toBe("CONFIRMED");
    expect(paid).toBeGreaterThan(0n);
    e = (await getOrder(access, o.id)).escrow!;
    expect(e.state).toMatchObject({ name: "Settled", releasedMinor: "1000000", refundedMinor: "0" });
    expect(e.evidence.map((x) => x.name)).toEqual(["OrderAuthorized", "OrderFunded", "OrderConfirmed", "OrderShipped", "OrderSettled"]);
    expect(e.evidence.every((x) => x.explorerUrl === null)).toBe(true);
    expect(await onHand(o.productId)).toBe(10);
    expect((await closeOrder(access, o.id, null)).status).toBe("CLOSED");
    await expectCode(prepareOperation(access, { kind: "AUTHORIZE_ORDER", orderId: o.id }), "INVALID_TRANSITION");
  });

  it("reading the chain again adds nothing, a replayed range adds nothing, and the books agree", async () => {
    const v = await getDb().chainVault.findUniqueOrThrow({ where: { storeId } });
    const count = () => getDb().chainEvent.count({ where: { storeId } });
    const n = await count();
    expect((await syncVault(getDb(), chain.client, v.id)).added).toBe(0);
    await getDb().chainVault.update({ where: { id: v.id }, data: { nextBlock: v.deployBlock } });
    // small steps, as after a long outage, and two readers at once
    await Promise.all([syncVault(getDb(), chain.client, v.id, { chunk: 7n }), syncVault(getDb(), chain.client, v.id, { chunk: 7n })]);
    await syncVault(getDb(), chain.client, v.id, { chunk: 7n });
    expect(await count()).toBe(n);
    expect(await reconcileTreasury(access)).toMatchObject({ differences: [] });
    expect((await listChainEvents(access)).items).toHaveLength(n);
    // a wrong copy is reported, not repaired
    await getDb().escrowOrder.updateMany({ where: { storeId }, data: { state: "Refunded" } });
    expect((await reconcileVault(getDb(), chain.client, v.id)).differences).toEqual([expect.objectContaining({ kind: "ORDER_STATE", stored: "Refunded", onChain: "Settled" })]);
    await getDb().escrowOrder.updateMany({ where: { storeId }, data: { state: "Settled" } });
    await expect(getDb().chainEvent.deleteMany({ where: { storeId } })).rejects.toThrow(/append-only/);
  });

  it("survives a crash between the provider's yes and the database, and a silent provider", async () => {
    const o = await orderReady();
    await sign({ kind: "AUTHORIZE_ORDER", orderId: o.id });
    const term = (await getDb().escrowTerm.findFirstOrThrow({ where: { orderId: o.id } })).id;
    const before = executor.calls;
    const real = executor.submit.bind(executor);
    executor.submit = async (...a) => {
      await real(...a);
      throw new Error("connection lost");
    };
    await expect(fundStep(deps(), term)).rejects.toThrow("connection lost");
    executor.submit = real;
    expect(await getDb().chainOperation.findFirst({ where: { termId: term, kind: "FUND_ORDER" } })).toMatchObject({ state: "SIGNING", circleTxId: null });
    expect(await fundStep(deps(), term)).toMatchObject({ result: "wait" });
    expect(await fundStep(deps(), term)).toEqual({ result: "done" });
    expect(executor.calls - before).toBe(1);

    // the supplier declines on the chain: the money is free again and the order can be canceled
    const e = (await getOrder(access, o.id)).escrow!;
    await act(supplierWallet, { kind: "REJECT_ORDER", id: e.terms!.chainOrderId });
    await refreshSupplierEscrow(o.token);
    const after = await getOrder(access, o.id);
    expect(after.escrow!.state).toMatchObject({ name: "Refunded", refundedMinor: "1000000" });
    expect((await cancelOrder(access, o.id, "declined on the chain", after.version)).status).toBe("CANCELED");
  });

  it("a provider that refuses, or an order over the daily limit, never leads to a payment", async () => {
    const o = await orderReady();
    await sign({ kind: "AUTHORIZE_ORDER", orderId: o.id });
    const term = (await getDb().escrowTerm.findFirstOrThrow({ where: { orderId: o.id } })).id;
    const real = executor.submit;
    executor.submit = async () => {
      throw new ExecutorRefused("CIRCLE_400");
    };
    for (let i = 0; i < 3; i++) expect(await fundStep(deps(), term)).toMatchObject({ result: "wait", reason: "REFUSED_BY_PROVIDER" });
    expect(await fundStep(deps(), term)).toEqual({ result: "failed", reason: "CIRCLE_400" });
    executor.submit = real;
    expect((await getOrder(access, o.id)).escrow!.state?.name).toBe("Authorized");
    expect((await sign({ kind: "REVOKE_ORDER", orderId: o.id })).state).toBe("CONFIRMED");
    expect((await getOrder(access, o.id)).escrow!).toMatchObject({ live: false, canAuthorize: true });
    await cancelOrder(access, o.id, "not needed", (await getOrder(access, o.id)).version);
  });

  it("a dispute locks the money until the resolver decides, and the split adds up", async () => {
    const o = await funded();
    const e = (await getOrder(access, o.id)).escrow!;
    const id = e.terms!.chainOrderId;
    await act(supplierWallet, { kind: "CONFIRM_ORDER", id });
    await expectCode(prepareOperation(access, { kind: "OPEN_DISPUTE", orderId: o.id }), "DISPUTE_NOT_OPEN");
    await refreshSupplierEscrow(o.token);
    const { proofHash } = await declareShipment(o.token, { trackingNumber: "VN-2" });
    await act(supplierWallet, { kind: "MARK_SHIPPED", id, proofHash });
    await refreshSupplierEscrow(o.token);
    await receiveGoods(access, o.id, { deliveryRef: "DN-2", lines: [{ orderLineId: o.line, qtyGood: 6, qtyDamaged: 4 }] });
    // a payment prepared before the dispute
    const pay = (await prepareOperation(access, { kind: "ACCEPT_RECEIPT", orderId: o.id })).operation;
    const d = await openDispute(access, o.id, { reason: "DAMAGED", description: "Four cans were crushed" });
    // from here on nobody can pay in full: not with a new request, not with the one from before
    await expectCode(prepareOperation(access, { kind: "ACCEPT_RECEIPT", orderId: o.id }), "DISPUTE_OPEN");
    await expectCode(ask(pay.id, "sign"), "DISPUTE_OPEN");
    await getDb().chainOperation.update({ where: { id: pay.id }, data: { state: "SIGNING" } });
    await expectCode(ask(pay.id, "send"), "DISPUTE_OPEN");
    await ask(pay.id, "cancel");
    expect((await sign({ kind: "OPEN_DISPUTE", orderId: o.id })).state).toBe("CONFIRMED");
    // and on the chain the contract refuses it by itself, whatever the app says
    const { address } = await getDb().ownerWallet.findUniqueOrThrow({ where: { storeId } });
    await expect(chain.client.simulateContract({ address: await vault(), abi: vaultAbi, functionName: "acceptReceipt", args: [id as Hex], account: address as Address })).rejects.toThrow("InvalidState");
    await expectCode(resolveDispute(access, d.id, { resolutionNote: "We agreed by phone" }), "ESCROW_OPEN");
    const token = (await createResolverLink(access, d.id)).url.split("#")[1]!;
    expect(await viewCase(token)).toMatchObject({ number: expect.any(String), reason: "DAMAGED", escrow: { state: "Disputed" }, resolver: resolver.account.address.toLowerCase() });
    await expectCode(viewCase(token.slice(0, -2) + "AA"), "LINK_INVALID");
    await expectCode(recordDecision(token, { supplierAmountMinor: "1000001", reason: "More than there is" }), "VALIDATION_FAILED");
    const decision = await recordDecision(token, { supplierAmountMinor: "600000", reason: "Six of ten arrived in good condition" });
    await act(resolver, { kind: "RESOLVE_DISPUTE", id, supplierAmount: decision.supplierAmountMinor, decisionHash: decision.decisionHash });
    const seen = await viewCase(token, { refresh: true });
    expect(seen.escrow).toMatchObject({ state: "PartiallySettled", releasedMinor: "600000", refundedMinor: "400000" });
    expect(await resolveDispute(access, d.id, { resolutionNote: "Paid six of ten" })).toMatchObject({ status: "RESOLVED" });
    expect((await listEscrows(access)).find((x) => x.orderId === o.id)).toMatchObject({ orderId: o.id });
    const elsewhere = await makeStore("Elsewhere");
    expect(await listEscrows(await requireStoreAccess(elsewhere.owner, elsewhere.store.id, "treasury.manage"))).toEqual([]);
    expect(await reconcileTreasury(access)).toMatchObject({ differences: [] });
  });

  it("the payment worker's own database rights are enough, and an order it gave up on is held after all", async () => {
    expect(await workerDb.$queryRaw`SELECT current_user::text AS "user"`).toEqual([{ user: "stockai_payments" }]);
    await expect(workerDb.auditEvent.findFirst()).rejects.toThrow(/permission denied/);
    const o = await orderReady(10_000);
    const { operation } = await prepareOperation(access, { kind: "AUTHORIZE_ORDER", orderId: o.id });
    expect(await sim.confirm(await askOwner(operation.id), auth)).toBe(true);
    // the browser was closed: the worker finds the owner's transaction by itself
    expect((await settleOperation(workerDb, chain.client, operation.id, chain.factory)).state).toBe("CONFIRMED");
    // tried as often as allowed, and the worker stopped in the middle of the last try
    const { id: termId } = await getDb().escrowTerm.findFirstOrThrow({ where: { orderId: o.id } });
    const mine = { type: "chain.fund_order", aggregateId: termId };
    const { maxAttempts } = await getDb().outboxJob.findFirstOrThrow({ where: mine });
    await getDb().outboxJob.updateMany({ where: mine, data: { status: "RUNNING", attempts: maxAttempts, lockedAt: new Date(Date.now() - 10 * 60_000) } });
    const before = executor.calls;
    for (let i = 0; i < 5 && (await getOrder(access, o.id)).escrow?.state?.name !== "Funded"; i++) {
      await getDb().outboxJob.updateMany({ where: mine, data: { dueAt: new Date(-1) } }); // before the orders other tests left waiting
      expect(await drainFundJob(deps())).toBe(true);
    }
    expect((await getOrder(access, o.id)).escrow!.state?.name).toBe("Funded");
    expect(executor.calls - before).toBe(1);
    expect(await getDb().auditEvent.count({ where: { storeId, action: "chain.fund_requested" } })).toBeGreaterThan(0);
  });

  it("a private RPC address, which may hold a key, never reaches the supplier or the resolver; the server still reads through it", async () => {
    const o = await funded(10_000);
    const d = await openDispute(access, o.id, { reason: "LATE", description: "Not here yet (SYNTHETIC)" });
    const resolverToken = (await createResolverLink(access, d.id)).url.split("#")[1]!;
    const routes = { supplier: await import("@/app/api/v1/supplier-links/route"), chain: await import("@/app/api/v1/supplier-links/chain/route"), resolver: await import("@/app/api/v1/resolver/route") };
    const call = async (handler: (req: Request, ctx: { params: Promise<object> }) => Promise<Response>, method: string, token: string, status = 200) => {
      const res = await handler(new Request("http://localhost:3000/x", { method, headers: { authorization: `Bearer ${token}`, origin: "http://localhost:3000", "content-type": "application/json", "idempotency-key": randomUUID() }, ...(method === "GET" ? {} : { body: "{}" }) }), { params: Promise.resolve({}) });
      const text = await res.text();
      expect([method, res.status, text]).toEqual([method, status, text]);
      const { data } = JSON.parse(text);
      return { text, escrow: data?.escrow ?? data };
    };
    const everything = async () => [
      await call(routes.supplier.GET as never, "GET", o.token), await call(routes.chain.POST as never, "POST", o.token),
      await call(routes.resolver.GET as never, "GET", resolverToken), await call(routes.resolver.PUT as never, "PUT", resolverToken),
    ];
    // on a chain on this computer the wallet has to be sent there, and there is nothing to hide
    for (const r of await everything()) expect(r.escrow).toMatchObject({ local: true, rpcUrl: chain.rpcUrl });

    const key = "FAKE-RPC-KEY-0123456789";
    const real = globalThis.fetch;
    let asked = 0;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes(key)) return real(input, init);
      asked++;
      return real(chain.rpcUrl, init);
    });
    process.env.ARC_RPC_URL = `https://rpc.example.com/v2/${key}?apikey=${key}`;
    resetEnvCacheForTests();
    try {
      for (const r of await everything()) {
        expect(r.text).not.toContain(key);
        expect(r.text).not.toContain("rpc.example.com");
        expect(r.escrow).toMatchObject({ local: false, rpcUrl: "https://rpc.testnet.arc.io", state: "Funded" });
      }
      expect(asked).toBeGreaterThan(0);

      // the provider refuses: the log says so and names the host, but neither the log nor the answer shows the key
      vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        return url.includes(key) ? Promise.resolve(new Response(`unknown api key ${key}`, { status: 401 })) : real(input, init);
      });
      const printed: string[] = [];
      const spies = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a) => void printed.push(a.map(String).join(" "))));
      try {
        expect((await call(routes.resolver.PUT as never, "PUT", resolverToken, 502)).text).not.toContain(key);
      } finally {
        spies.forEach((x) => x.mockRestore());
      }
      const line = printed.find((l) => l.includes("chain.rpc_failed"));
      expect(line).toContain("rpc.example.com");
      expect(printed.join("\n")).not.toContain(key);
    } finally {
      process.env.ARC_RPC_URL = chain.rpcUrl;
      resetEnvCacheForTests();
      vi.unstubAllGlobals();
    }
  });

  it("when a step of holding an order gets no answer, the log is cut after the key is hidden, not before", async () => {
    const mine = { type: "chain.fund_order", aggregateId: randomUUID() };
    await getDb().outboxJob.create({ data: { ...mine, storeId, dedupeKey: `test:${mine.aggregateId}` } });
    const key = "FAKE-RPC-KEY-0123456789";
    vi.stubEnv("ARC_RPC_URL", `https://rpc.example.com/v2/${key}`);
    const lines: string[] = [];
    try {
      // whatever the length of the text before it, no part of the key is left at the end
      for (const before of [100, 185, 190, 195]) {
        await getDb().outboxJob.updateMany({ where: mine, data: { dueAt: new Date(-1) } });
        const escrowTerm = { findUnique: () => Promise.reject(new Error(`${"x".repeat(before)} ${key}`)) };
        const db = new Proxy(workerDb, { get: (t, k) => (k === "escrowTerm" ? escrowTerm : Reflect.get(t, k)) });
        expect(await drainFundJob({ ...deps(), db, log: (msg, meta) => void lines.push(redact(JSON.stringify({ msg, ...meta }))) })).toBe(true);
      }
    } finally {
      vi.unstubAllEnvs();
      await getDb().outboxJob.deleteMany({ where: mine });
    }
    expect(lines.filter((l) => l.includes("fund.retry"))).toHaveLength(4);
    expect(lines.join("\n")).not.toContain("FAKE");
  });

  it("the supplier's answered link stays open while the money is held, then ends; the store can take it back before", async () => {
    const o = await funded(10_000);
    const { viewSupplierLink, revokeSupplierLinks } = await import("@/lib/server/services/supplier-links");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 200 * DAY });
    try {
      expect(await viewSupplierLink(o.token)).toMatchObject({ state: "ANSWERED", escrow: { state: "Funded" } });
      await act(supplierWallet, { kind: "REJECT_ORDER", id: o.chainId });
      expect(await refreshSupplierEscrow(o.token)).toMatchObject({ state: "Refunded" });
      await expectCode(viewSupplierLink(o.token), "LINK_EXPIRED");
    } finally {
      vi.useRealTimers();
    }
    const other = await funded(10_000);
    expect(await revokeSupplierLinks(access, other.id)).toEqual({ revoked: 1 });
    await expectCode(declareShipment(other.token, { trackingNumber: "VN-77" }), "LINK_REVOKED");
    await expectCode(refreshSupplierEscrow(other.token), "LINK_REVOKED");
    // the store can give the supplier another one
    const fresh = (await createSupplierLink(access, other.id, {})).url.split("#")[1]!;
    expect(await viewSupplierLink(fresh)).toMatchObject({ state: "FOLLOW", escrow: { state: "Funded" } });
    await act(supplierWallet, { kind: "REJECT_ORDER", id: other.chainId });
    await refreshSupplierEscrow(fresh);
    // nothing of these two stays in the budget of the tests below
    for (const { id } of [o, other]) await cancelOrder(access, id, "declined on the chain", (await getOrder(access, id)).version);
  });

  it("frozen: nothing new is authorized, and the free balance can still leave to the owner's wallet", async () => {
    const o = await orderReady();
    expect((await sign({ kind: "FREEZE" })).state).toBe("CONFIRMED");
    expect((await getTreasury(access)).vault?.state?.frozen).toBe(true);
    await prepareOperation(access, { kind: "AUTHORIZE_ORDER", orderId: o.id }).then(() => expect.fail(), (x) => expect(x).toMatchObject({ code: "CHAIN_REFUSED", details: { reason: "Frozen" } }));
    expect((await sign({ kind: "WITHDRAW", amountMinor: "100000" })).state).toBe("CONFIRMED");
    expect((await sign({ kind: "UNFREEZE" })).state).toBe("CONFIRMED");
  });

  // last: it moves the clock of the chain
  it("the buyer stays silent: after the deadline the supplier brings the order before the resolver, and nobody is paid by itself", async () => {
    const o = await funded(10_000);
    const terms = (await getOrder(access, o.id)).escrow!.terms!;
    const id = terms.chainOrderId;
    await act(supplierWallet, { kind: "CONFIRM_ORDER", id });
    await act(supplierWallet, { kind: "MARK_SHIPPED", id, proofHash: `0x${"ab".repeat(32)}` });
    expect(await supplierEscrow(storeId, o.id, true)).toMatchObject({ state: "Shipped", inspectionOver: false });
    await expect(act(supplierWallet, { kind: "ESCALATE_OVERDUE", id })).rejects.toThrow();
    const after = new Date(terms.inspectionDeadline).getTime() + 60_000;
    await chain.warp(Math.ceil((after - Number((await chain.client.getBlock()).timestamp) * 1000) / 1000));
    vi.useFakeTimers({ toFake: ["Date"], now: after });
    try {
      expect(await supplierEscrow(storeId, o.id, true)).toMatchObject({ state: "Shipped", inspectionOver: true });
      await act(supplierWallet, { kind: "ESCALATE_OVERDUE", id });
      expect(await supplierEscrow(storeId, o.id, true)).toMatchObject({ state: "Disputed", releasedMinor: "0", refundedMinor: "0" });
    } finally {
      vi.useRealTimers();
    }
  });
});
