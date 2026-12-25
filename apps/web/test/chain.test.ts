import { randomUUID } from "node:crypto";
import { mnemonicToAccount, generateMnemonic, english } from "viem/accounts";
import type { Address, Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildCalls, CEILINGS, sameCalls, type VaultAction } from "@stockai/chain";
import { reconcileVault, syncVault } from "@stockai/chain/db";
import { drainFundJob, ExecutorRefused, fundStep, type Executor } from "@stockai/chain/fund";
import { localChainReady, startLocalChain, type LocalChain } from "@stockai/chain/testing";
import type { Actor } from "@/lib/server/auth/actor";
import { resetEnvCacheForTests } from "@/lib/server/env";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { getBudget } from "@/lib/server/services/budget";
import { openDispute, resolveDispute } from "@/lib/server/services/disputes";
import { listEscrows } from "@/lib/server/services/escrow";
import { approveOrder, cancelOrder, closeOrder, createOrder, getOrder, submitOrder } from "@/lib/server/services/orders";
import { confirmRecoveryDrill, confirmRecoveryKey, linkOwnerWallet, startOwnerWalletLink } from "@/lib/server/services/owner-wallet";
import { computeModularAddress } from "@/lib/server/circle/modular";
import { confirmQuote, createQuote, getQuote } from "@/lib/server/services/quotes";
import { receiveGoods } from "@/lib/server/services/receipts";
import { recordDecision, resolverLink, viewCase } from "@/lib/server/services/resolver";
import { declareShipment, refreshSupplierEscrow, supplierEscrow } from "@/lib/server/services/supplier-escrow";
import { createSupplierLink, respondSupplierLink } from "@/lib/server/services/supplier-links";
import { createWalletRequest, proveWallet, viewWalletRequest } from "@/lib/server/services/supplier-wallet";
import { createSupplier } from "@/lib/server/services/suppliers";
import { advanceOperation, checkOperation, getTreasury, listChainEvents, prepareOperation, reconcileTreasury, type PrepareInput } from "@/lib/server/services/treasury";
import { makePasskey } from "./arc";
import { addMemberDirect, expectCode, makeProduct, makeStore } from "./factories";

// The whole payment path on a chain on this computer: real contracts, a mock USDC, stand-ins for the smart wallet
// and the bundler. Nothing here is evidence of Arc Testnet.
const saved = { ...process.env };
const DAY = 86_400_000;
type Wallet = Awaited<ReturnType<LocalChain["wallet"]>>;

describe.skipIf(!localChainReady())("payments through the vault, on a local chain", () => {
  let chain: LocalChain;
  let executorWallet: Wallet, resolver: Wallet, supplierWallet: Wallet;
  let executor: Executor & { calls: number };
  let owner: Actor, access: StoreAccess, storeId: string, supplierId: string, walletAddress: Address;
  const log = () => undefined;
  const deps = () => ({ db: getDb(), client: chain.client, factory: chain.factory, executor, log });

  /** The browser's part: rebuild, compare, report, sign (stand-in), report, send, ask the server for the outcome. */
  async function sign(input: PrepareInput) {
    const { operation, target } = await prepareOperation(access, input);
    expect(sameCalls(operation.calls, buildCalls(target, operation.action))).toBe(true);
    const userOpHash: Hex = `0x${randomUUID().replaceAll("-", "").repeat(2)}`;
    await advanceOperation(access, operation.id, { step: "sign", userOpHash });
    await advanceOperation(access, operation.id, { step: "send" });
    await chain.ownerSends(walletAddress, operation.calls, userOpHash);
    return checkOperation(access, operation.id);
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
    [executorWallet, resolver, supplierWallet] = await Promise.all([chain.wallet(), chain.wallet(), chain.wallet()]);
    Object.assign(process.env, {
      ENABLE_ARC_TESTNET: "true", CIRCLE_CLIENT_KEY: "TEST_CLIENT_KEY:unit-test-only", ARC_RPC_URL: chain.rpcUrl,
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
    const s = await makeStore("Arc store");
    owner = s.owner;
    storeId = s.store.id;
    await getDb().store.update({ where: { id: storeId }, data: { mode: "ARC_TESTNET" } });
    access = await requireStoreAccess(owner, storeId, "treasury.manage");
    supplierId = (await createSupplier(access, { name: "Supplier A" })).id as string;
  }, 60_000);
  afterAll(async () => {
    chain?.stop();
    for (const k of ["ENABLE_ARC_TESTNET", "CIRCLE_CLIENT_KEY", "ARC_RPC_URL", "ARC_FACTORY_ADDRESS", "ARC_EXECUTOR_ADDRESS", "ARC_RESOLVER_ADDRESS"]) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    resetEnvCacheForTests();
  });

  it("creates the vault from the owner's wallet, and takes no deposit before recovery was tried out", async () => {
    const pk = makePasskey();
    walletAddress = await computeModularAddress(pk.id, pk.publicKey);
    const prove = async (k: ReturnType<typeof makePasskey>) => {
      const ch = await startOwnerWalletLink(access);
      return { credentialId: k.id, publicKey: k.publicKey, nonce: ch.nonce, expiresAt: ch.expiresAt, ...k.sign(ch.challenge) };
    };
    await expectCode(prepareOperation(access, { kind: "CREATE_VAULT" }), "VAULT_REQUIRED");
    await linkOwnerWallet(access, { address: walletAddress, ...(await prove(pk)) });
    await chain.makeOwner(walletAddress);
    await chain.addWalletOwner(walletAddress, { publicKey: pk.publicKey as Hex });
    await chain.mint(walletAddress, 5_000_000n);
    await expectCode(prepareOperation(access, { kind: "DEPOSIT", amountMinor: "1000000" }), "VAULT_REQUIRED");

    expect(await sign({ kind: "CREATE_VAULT" })).toMatchObject({ state: "CONFIRMED", explorerUrl: null });
    await expectCode(prepareOperation(access, { kind: "CREATE_VAULT" }), "VAULT_EXISTS");
    await expectCode(prove(makePasskey()).then(async (p) => linkOwnerWallet(access, { address: await computeModularAddress(p.credentialId, p.publicKey), ...p })), "VAULT_EXISTS");

    await expectCode(prepareOperation(access, { kind: "DEPOSIT", amountMinor: "1000000" }), "RECOVERY_REQUIRED");
    const recovery = mnemonicToAccount(generateMnemonic(english)).address;
    await expectCode(confirmRecoveryKey(access, { recoveryAddress: recovery }), "RECOVERY_REQUIRED");
    await chain.addWalletOwner(walletAddress, { address: recovery });
    await confirmRecoveryKey(access, { recoveryAddress: recovery });
    await expectCode(prepareOperation(access, { kind: "DEPOSIT", amountMinor: "1000000" }), "RECOVERY_REQUIRED");
    // the drill needs a different passkey that the chain lists as an owner
    const second = makePasskey();
    await expectCode(prove(pk).then((p) => confirmRecoveryDrill(access, p)), "PASSKEY_INVALID");
    await expectCode(prove(second).then((p) => confirmRecoveryDrill(access, p)), "PASSKEY_INVALID");
    await chain.addWalletOwner(walletAddress, { publicKey: second.publicKey as Hex });
    await confirmRecoveryDrill(access, await prove(second));

    await expectCode(prepareOperation(access, { kind: "DEPOSIT", amountMinor: "9000000" }), "CHAIN_REFUSED");
    expect((await sign({ kind: "DEPOSIT", amountMinor: "3500000" })).state).toBe("CONFIRMED");
    expect((await getTreasury(access)).vault?.state).toMatchObject({ freeMinor: "3500000", lockedMinor: "0", maxOrderMinor: "0" });
    // the vault's free balance is the budget now, not a number somebody typed
    expect(await getBudget(access)).toMatchObject({ source: "VAULT", availableMinor: "3500000" });
  });

  it("refuses what the contract would refuse before anybody signs, and hides everything from other roles", async () => {
    const over = { kind: "SET_POLICY", maxOrderMinor: "9000000", maxDailyMinor: "9000000", maxPeriodMinor: "9000000", maxLockedMinor: "9000000" } as const;
    await prepareOperation(access, over).then(() => expect.fail(), (e) => expect(e).toMatchObject({ code: "CHAIN_REFUSED", details: { reason: "InvalidPolicy" } }));
    await expect(prepareOperation(access, { kind: "FUND_ORDER", orderId: randomUUID() } as never)).rejects.toThrow();
    await expect(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "1", to: supplierWallet.account.address } as never)).resolves.toMatchObject({ operation: { action: { kind: "WITHDRAW", amount: "1" } } });
    const manager = await addMemberDirect(storeId, "MANAGER");
    await expect(requireStoreAccess(manager, storeId, "treasury.manage")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const other = await makeStore("Other");
    const foreign = await requireStoreAccess(other.owner, other.store.id, "treasury.manage");
    await expectCode(getTreasury(foreign), "ARC_ONLY");
    const op = await getDb().chainOperation.findFirstOrThrow({ where: { storeId } });
    await expectCode(advanceOperation(foreign, op.id, { step: "cancel" }), "NOT_FOUND");
  });

  it("a replaced or canceled request can no longer be signed or sent", async () => {
    const a = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" })).operation;
    const hash = `0x${"ab".repeat(32)}`;
    await advanceOperation(access, a.id, { step: "sign", userOpHash: hash });
    const b = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "3" })).operation;
    await expectCode(advanceOperation(access, a.id, { step: "send" }), "OPERATION_STATE");
    // a hash belongs to one request for ever
    await expectCode(advanceOperation(access, b.id, { step: "sign", userOpHash: hash }), "OPERATION_STATE");
    await advanceOperation(access, b.id, { step: "cancel" });
    await expectCode(advanceOperation(access, b.id, { step: "sign", userOpHash: `0x${"cd".repeat(32)}` }), "OPERATION_STATE");
    await expect(getDb().chainOperation.update({ where: { id: b.id }, data: { payloadHash: "0".repeat(64) } })).rejects.toThrow(/cannot change/);
  });

  it("while a sent request has no known outcome, a second one of its kind is refused", async () => {
    const a = (await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" })).operation;
    await advanceOperation(access, a.id, { step: "sign", userOpHash: `0x${"ef".repeat(32)}` });
    await advanceOperation(access, a.id, { step: "send" });
    expect((await checkOperation(access, a.id)).state).toBe("SUBMITTED");
    await expectCode(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" }), "OPERATION_OPEN");
    // nobody has seen it for an hour: a person decides, StockAI does not guess
    await getDb().chainOperation.update({ where: { id: a.id }, data: { submittedAt: new Date(Date.now() - 2 * 3600_000) } });
    expect(await checkOperation(access, a.id)).toMatchObject({ state: "NEEDS_REVIEW", error: "NOT_SEEN" });
    await expectCode(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "2" }), "OPERATION_OPEN");
    await advanceOperation(access, a.id, { step: "dismiss" });
    expect((await sign({ kind: "WITHDRAW", amountMinor: "500000" })).state).toBe("CONFIRMED");
  });

  it("Circle says no: the request is under review, and the chain still has the last word", async () => {
    const hash: Hex = `0x${randomUUID().replaceAll("-", "").repeat(2)}`;
    const { operation: a } = await prepareOperation(access, { kind: "WITHDRAW", amountMinor: "1000" });
    await expectCode(advanceOperation(access, a.id, { step: "refused" }), "OPERATION_STATE"); // nothing was sent yet
    await advanceOperation(access, a.id, { step: "sign", userOpHash: hash });
    await advanceOperation(access, a.id, { step: "send" });
    expect(await advanceOperation(access, a.id, { step: "refused" })).toMatchObject({ state: "NEEDS_REVIEW", error: "REFUSED_BY_PROVIDER" });
    await expectCode(prepareOperation(access, { kind: "WITHDRAW", amountMinor: "1000" }), "OPERATION_OPEN");
    // it was sent after all
    await chain.ownerSends(walletAddress, a.calls, hash);
    expect((await checkOperation(access, a.id)).state).toBe("CONFIRMED");
    await sign({ kind: "DEPOSIT", amountMinor: "1000" });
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
    const own = (await viewWalletRequest({ token: second, address: resolver.account.address })).message!;
    await expectCode(proveWallet({ token: second, address: resolver.account.address, signature: await resolver.signMessage({ message: own }) }), "VALIDATION_FAILED");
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
    expect((await sign({ kind: "AUTHORIZE_ORDER", orderId: o.id })).state).toBe("CONFIRMED");
    await expectCode(prepareOperation(access, { kind: "AUTHORIZE_ORDER", orderId: o.id }), "ESCROW_OPEN");
    await expectCode(cancelOrder(access, o.id, "changed my mind", (await getOrder(access, o.id)).version), "ESCROW_OPEN");

    // the executor funds it once, however often the step is repeated
    const term = (await getDb().escrowTerm.findFirstOrThrow({ where: { orderId: o.id }, orderBy: { attempt: "desc" } })).id;
    const before = executor.calls;
    expect(await fundStep(deps(), term)).toMatchObject({ result: "wait" });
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
    await receiveGoods(access, o.id, { deliveryRef: "DN-2", lines: [{ orderLineId: o.line, qtyGood: 6, qtyDamaged: 4 }] });
    const d = await openDispute(access, o.id, { reason: "DAMAGED", description: "Four cans were crushed" });
    expect((await sign({ kind: "OPEN_DISPUTE", orderId: o.id })).state).toBe("CONFIRMED");
    await expectCode(resolveDispute(access, d.id, { resolutionNote: "We agreed by phone" }), "ESCROW_OPEN");
    const token = (await resolverLink(access, d.id)).url.split("#")[1]!;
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
