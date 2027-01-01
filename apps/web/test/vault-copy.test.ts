import { createHash, randomUUID } from "node:crypto";
import type { Address, Hex } from "viem";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FUND_JOB, settleOperation, syncVault } from "@stockai/chain/db";
import { localChainReady, startLocalChain, type LocalChain } from "@stockai/chain/testing";
import type { Db } from "@stockai/db";
import type { Actor } from "@/lib/server/auth/actor";
import { resetEnvCacheForTests } from "@/lib/server/env";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { openDispute } from "@/lib/server/services/disputes";
import { approveOrder, createOrder, getOrder, submitOrder } from "@/lib/server/services/orders";
import { confirmQuote, createQuote, getQuote } from "@/lib/server/services/quotes";
import { receiveGoods } from "@/lib/server/services/receipts";
import { createSupplierLink, respondSupplierLink } from "@/lib/server/services/supplier-links";
import { createWalletRequest, proveWallet, viewWalletRequest } from "@/lib/server/services/supplier-wallet";
import { createSupplier } from "@/lib/server/services/suppliers";
import { checkOperation, getTreasury, operationAheadOfVault, prepareOperation, type PrepareInput } from "@/lib/server/services/treasury";
import { addMemberDirect, makeProduct, makeStore } from "./factories";
import { roleDb } from "./role-db";

// A result is stored in two steps: the operation is CONFIRMED, then the vault's new figures are copied. The payment
// worker may be between the two when the page asks. The order of events is fixed here, nothing depends on timing. The
// contracts are real, the chain is on this computer: no evidence of Arc Testnet.

type ChainDb = typeof import("@stockai/chain/db");
/** what stands in the way of the page's own two reads of the chain; null lets them through */
const gate: { settle: ((...a: Parameters<ChainDb["settleOperation"]>) => Promise<never>) | null; copy: (() => Promise<never>) | null; copies: number } = { settle: null, copy: null, copies: 0 };
let page: Db | null = null;
vi.mock("@stockai/chain/db", async (original) => {
  const real = await original<ChainDb>();
  const ofPage = (db: unknown) => page !== null && db === page;
  return {
    ...real,
    settleOperation: (...a: Parameters<ChainDb["settleOperation"]>) => (ofPage(a[0]) && gate.settle ? gate.settle(...a) : real.settleOperation(...a)),
    syncVault: (...a: Parameters<ChainDb["syncVault"]>) => {
      if (!ofPage(a[0])) return real.syncVault(...a);
      gate.copies++;
      return gate.copy ? gate.copy() : real.syncVault(...a);
    },
  };
});

const DAY = 86_400_000;
const ENV = ["ENABLE_ARC_TESTNET", "CIRCLE_APP_ID", "CIRCLE_API_KEY", "ARC_RPC_URL", "ARC_FACTORY_ADDRESS", "ARC_EXECUTOR_ADDRESS", "ARC_RESOLVER_ADDRESS"] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
type Wallet = Awaited<ReturnType<LocalChain["wallet"]>>;

describe.skipIf(!localChainReady())("the worker confirmed first, and has not copied the vault yet", () => {
  let chain: LocalChain, worker: Db;
  let ownerWallet: Wallet, executor: Wallet, resolver: Wallet, supplierWallet: Wallet;
  let owner: Actor, access: StoreAccess, storeId: string, supplierId: string, supplierWalletId: string;

  const setEnv = (values: Partial<Record<(typeof ENV)[number], string>>) => {
    Object.assign(process.env, values);
    resetEnvCacheForTests();
  };
  const row = (id: string) => getDb().chainOperation.findUniqueOrThrow({ where: { id } });
  const vaultRow = () => getDb().chainVault.findUniqueOrThrow({ where: { storeId } });
  const copyIsOlderThan = async (id: string) => ((await vaultRow()).syncedBlock ?? -1n) < (await row(id)).blockNumber!;

  /** prepared, and sent by the owner's wallet: on the chain, and nobody has looked it up */
  async function sent(input: PrepareInput) {
    const { operation, more } = await prepareOperation(access, input);
    await getDb().chainOperation.update({ where: { id: operation.id }, data: { state: "SUBMITTED", submittedAt: new Date() } });
    const [call] = operation.calls;
    await chain.client.waitForTransactionReceipt({ hash: await ownerWallet.sendTransaction({ to: call!.to as Address, data: call!.data as Hex }) });
    return { id: operation.id, more };
  }
  async function confirmedByWorker(input: PrepareInput) {
    const op = await sent(input);
    expect((await settleOperation(worker, chain.client, op.id, chain.factory)).state).toBe("CONFIRMED");
    expect(await copyIsOlderThan(op.id)).toBe(true);
    return op;
  }
  /** the whole action as the page sees it, the worker being first each time */
  async function workerFirst(input: PrepareInput): Promise<void> {
    const { id, more } = await confirmedByWorker(input);
    const answer = await checkOperation(access, id);
    expect(answer).toMatchObject({ state: "CONFIRMED", error: null });
    expect(await copyIsOlderThan(id), "the vault is still the old one although the page was told CONFIRMED").toBe(false);
    expect(answer.vaultBehind).toBe(false);
    if (more) await workerFirst(input);
  }
  const state = async () => (await getTreasury(access)).vault!.state!;

  async function orderReady() {
    const product = await makeProduct(owner, storeId, { baseUnit: "can", packSize: 1 });
    const q = await createQuote(access, { supplierId, expiresAt: new Date(Date.now() + 30 * DAY).toISOString(), shippingFeeMinor: 0, lines: [{ productId: product.id, unitPriceMinor: 10_000, moqUnits: 1, leadDays: 2 }] });
    await confirmQuote(access, q.id, (await getQuote(access, q.id)).version);
    let o = await createOrder(access, { supplierId, quoteId: q.id, lines: [{ productId: product.id, qtyOrdered: 10 }] });
    o = await submitOrder(access, o.id, o.version);
    o = await approveOrder(access, o.id, { revision: o.revision, approvedHash: o.contentHash });
    await respondSupplierLink((await createSupplierLink(access, o.id, {})).url.split("#")[1]!, { decision: "CONFIRMED" });
    return { id: o.id, line: o.lines[0]!.id };
  }

  beforeAll(async () => {
    chain = await startLocalChain(18_550);
    [ownerWallet, executor, resolver, supplierWallet] = (await Promise.all([chain.wallet(), chain.wallet(), chain.wallet(), chain.wallet()])) as [Wallet, Wallet, Wallet, Wallet];
    setEnv({
      ENABLE_ARC_TESTNET: "true", CIRCLE_APP_ID: randomUUID(), CIRCLE_API_KEY: "TEST_API_KEY:simulation:only", ARC_RPC_URL: chain.rpcUrl, ARC_FACTORY_ADDRESS: chain.factory,
      ARC_EXECUTOR_ADDRESS: executor.account.address, ARC_RESOLVER_ADDRESS: resolver.account.address,
    });
    worker = await roleDb("stockai_payments");
    const s = await makeStore("Copy store");
    storeId = s.store.id;
    owner = s.owner;
    await getDb().store.update({ where: { id: storeId }, data: { mode: "ARC_TESTNET" } });
    access = await requireStoreAccess(s.owner, storeId, "treasury.manage");
    await getDb().ownerWallet.create({ data: { storeId, userId: s.owner.userId, circleWalletId: randomUUID(), address: ownerWallet.account.address.toLowerCase(), chainId: 5_042_002, accountType: "EOA" } });
    await chain.mint(ownerWallet.account.address, 10_000_000n);
    supplierId = (await createSupplier(access, { name: "Supplier" })).id as string;
    const token = (await createWalletRequest(access, supplierId)).url.split("#")[1]!;
    const { address } = supplierWallet.account;
    const { message } = await viewWalletRequest({ token, address });
    await proveWallet({ token, address, signature: await supplierWallet.signMessage({ message: message! }) });
    supplierWalletId = (await getDb().supplierWallet.findFirstOrThrow({ where: { storeId } })).id;
    page = getDb();
  }, 60_000);
  afterEach(() => Object.assign(gate, { settle: null, copy: null, copies: 0 }));
  afterAll(async () => {
    chain?.stop();
    await worker?.$disconnect();
    // the order authorized here is never paid, and its chain is gone: a later file's worker must not find the job
    if (storeId) await getDb().outboxJob.deleteMany({ where: { storeId, type: FUND_JOB } });
    for (const k of ENV) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    resetEnvCacheForTests();
  });

  it("creating the vault: the page sees it at once", async () => {
    await workerFirst({ kind: "CREATE_VAULT" });
    expect(await state()).toMatchObject({ freeMinor: "0", frozen: false });
  });

  it("depositing, both steps, and withdrawing", async () => {
    await workerFirst({ kind: "DEPOSIT", amountMinor: "3000000" });
    expect((await state()).freeMinor).toBe("3000000");
    await workerFirst({ kind: "WITHDRAW", amountMinor: "500000" });
    expect((await state()).freeMinor).toBe("2500000");
  });

  it("changing the limits, allowing a supplier's wallet, freezing", async () => {
    await workerFirst({ kind: "SET_POLICY", maxOrderMinor: "1000000", maxDailyMinor: "2000000", maxPeriodMinor: "3000000", maxLockedMinor: "2000000" });
    expect(await state()).toMatchObject({ maxOrderMinor: "1000000", maxDailyMinor: "2000000", maxPeriodMinor: "3000000", maxLockedMinor: "2000000" });
    await workerFirst({ kind: "SET_SUPPLIER", supplierWalletId, allowed: true, confirmedByPhone: true });
    expect((await getTreasury(access)).suppliers[0]!.allowed).toBe(true);
    await workerFirst({ kind: "FREEZE" });
    expect((await state()).frozen).toBe(true);
    await workerFirst({ kind: "UNFREEZE" });
    expect((await state()).frozen).toBe(false);
  });

  it("authorizing an order, and asking the resolver to decide", async () => {
    const o = await orderReady();
    const shown = async () => (await getOrder(access, o.id)).escrow!;
    await workerFirst({ kind: "AUTHORIZE_ORDER", orderId: o.id });
    expect((await shown()).state?.name).toBe("Authorized");

    // the executor and the supplier act on the chain
    const { address } = await vaultRow();
    const id = (await shown()).terms!.chainOrderId;
    const act = (w: Wallet, a: Parameters<LocalChain["send"]>[2]) => chain.send(w, address as Address, a);
    await act(executor, { kind: "FUND_ORDER", id, supplier: supplierWallet.account.address, amount: "100000" });
    await act(supplierWallet, { kind: "CONFIRM_ORDER", id });
    await act(supplierWallet, { kind: "MARK_SHIPPED", id, proofHash: `0x${"ab".repeat(32)}` });
    await syncVault(worker, chain.client, (await vaultRow()).id);
    await receiveGoods(access, o.id, { deliveryRef: "DN-1", lines: [{ orderLineId: o.line, qtyGood: 6, qtyDamaged: 4 }] });
    await openDispute(access, o.id, { reason: "DAMAGED", description: "Four cans were crushed" });
    await workerFirst({ kind: "OPEN_DISPUTE", orderId: o.id });
    expect((await shown()).state?.name).toBe("Disputed");
  });

  it("the copy is read only when it is missing or older: afterwards the chain is not asked at all", async () => {
    const { id } = await confirmedByWorker({ kind: "WITHDRAW", amountMinor: "1" });
    await checkOperation(access, id);
    expect(gate.copies).toBe(1);
    setEnv({ ARC_RPC_URL: "http://127.0.0.1:9" }); // nobody answers here
    try {
      expect(await checkOperation(access, id)).toMatchObject({ state: "CONFIRMED", vaultBehind: false });
    } finally {
      setEnv({ ARC_RPC_URL: chain.rpcUrl });
    }
    expect(gate.copies).toBe(1);
  });

  it("the RPC does not answer: still CONFIRMED, said to be behind, and up to date once it answers", async () => {
    const before = (await state()).freeMinor;
    const { id } = await confirmedByWorker({ kind: "WITHDRAW", amountMinor: "1000" });
    setEnv({ ARC_RPC_URL: "http://127.0.0.1:9" });
    try {
      expect(await checkOperation(access, id)).toMatchObject({ state: "CONFIRMED", error: null, vaultBehind: true });
    } finally {
      setEnv({ ARC_RPC_URL: chain.rpcUrl });
    }
    expect((await state()).freeMinor).toBe(before);
    // every page of the store knows it, for those who may ask again
    expect(await operationAheadOfVault(access)).toBe(id);
    const manager = await requireStoreAccess(await addMemberDirect(storeId, "MANAGER"), storeId, "store.read");
    expect(await operationAheadOfVault(manager)).toBeNull();

    expect(await checkOperation(access, id)).toMatchObject({ state: "CONFIRMED", vaultBehind: false });
    expect((await state()).freeMinor).toBe((BigInt(before) - 1000n).toString());
    expect(await operationAheadOfVault(access)).toBeNull();
    expect((await row(id)).state).toBe("CONFIRMED");
  });

  it("the page itself confirmed it, and only the copy failed: not an error either", async () => {
    const { id } = await sent({ kind: "WITHDRAW", amountMinor: "1" });
    gate.copy = async () => { throw new Error("rpc is gone"); };
    expect(await checkOperation(access, id)).toMatchObject({ state: "CONFIRMED", error: null, vaultBehind: true });
    gate.copy = null;
    expect(await checkOperation(access, id)).toMatchObject({ state: "CONFIRMED", vaultBehind: false });
  });

  it("the page's look at the chain failed while the worker confirmed: the page is told CONFIRMED", async () => {
    const { id } = await sent({ kind: "WITHDRAW", amountMinor: "1" });
    gate.settle = async () => {
      await settleOperation(worker, chain.client, id, chain.factory);
      throw new Error("rpc is gone");
    };
    expect(await checkOperation(access, id)).toMatchObject({ state: "CONFIRMED", vaultBehind: false });
  });

  it("the chain does not answer and nobody knows the result: an honest error, and the request stays open", async () => {
    const { id } = await sent({ kind: "WITHDRAW", amountMinor: "1" });
    gate.settle = async () => { throw new Error("rpc is gone"); };
    await expect(checkOperation(access, id)).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect((await row(id)).state).toBe("SUBMITTED");
    gate.settle = null;
    expect((await checkOperation(access, id)).state).toBe("CONFIRMED");
  });

  it("a copy that takes too long does not hold the answer back", async () => {
    const { id } = await confirmedByWorker({ kind: "WITHDRAW", amountMinor: "1" });
    gate.copy = () => new Promise(() => {});
    expect(await checkOperation(access, id)).toMatchObject({ state: "CONFIRMED", vaultBehind: true });
  });

  it("the right to manage the vault and the limit on requests still come first", async () => {
    const op = await getDb().chainOperation.findFirstOrThrow({ where: { storeId, state: "CONFIRMED" } });
    const manager = await requireStoreAccess(await addMemberDirect(storeId, "MANAGER"), storeId, "store.read");
    await expect(checkOperation(manager, op.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const other = await makeStore("Other");
    await expect(checkOperation(await requireStoreAccess(other.owner, other.store.id, "treasury.manage"), op.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await getDb().rateLimit.updateMany({ where: { keyHash: createHash("sha256").update(`chain-check:${storeId}`).digest("hex") }, data: { count: 240 } });
    await expect(checkOperation(access, op.id)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(gate.copies).toBe(0);
  });
});
