import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import { buildCalls, chainOrderId, CEILINGS, checkVault, NO_CEILING, readCeilings, explorerTx, findTransaction, nativeToUsdcCeil, OWNER_KINDS, readCanFund, readOrder, readVaultState, sameCalls, termsHash, USDC, verifyAction, type VaultAction } from "./index";
import { collectProof } from "./proof";
import { localChainReady, startLocalChain, type LocalChain } from "./testing";

const id32 = (s: string) => keccak256(toHex(s));

describe("calls", () => {
  const target = { vault: "0x1111111111111111111111111111111111111111", factory: "0x2222222222222222222222222222222222222222" };
  it("go only to USDC, the vault or the factory, and carry no value", () => {
    const to = (a: VaultAction) => buildCalls(target, a).map((c) => c.to.toLowerCase());
    // one call each: a plain wallet cannot send two at once
    expect(to({ kind: "APPROVE_DEPOSIT", amount: "5" })).toEqual([USDC]);
    expect(to({ kind: "DEPOSIT", amount: "5" })).toEqual([target.vault]);
    expect(Object.keys(buildCalls(target, { kind: "DEPOSIT", amount: "5" })[0]!).sort()).toEqual(["data", "to"]);
    expect(OWNER_KINDS).not.toContain("FUND_ORDER");
  });
  it("refuse malformed input", () => {
    expect(() => buildCalls(target, { kind: "WITHDRAW", amount: "-1" })).toThrow();
    expect(() => buildCalls(target, { kind: "WITHDRAW", amount: "1.5" })).toThrow();
    expect(() => buildCalls(target, { kind: "FUND_ORDER", id: "0x12", supplier: target.vault, amount: "1" })).toThrow();
    expect(() => buildCalls(target, { kind: "SET_SUPPLIER", supplier: "0x12", allowed: true })).toThrow();
    expect(() => buildCalls({ ...target, vault: null }, { kind: "FREEZE" })).toThrow("NO_VAULT");
  });
  it("are compared field by field", () => {
    const a = buildCalls(target, { kind: "DEPOSIT", amount: "5" });
    expect(sameCalls(a, buildCalls(target, { kind: "DEPOSIT", amount: "5" }))).toBe(true);
    expect(sameCalls(a, buildCalls(target, { kind: "DEPOSIT", amount: "6" }))).toBe(false);
    expect(sameCalls(a, a.slice(1))).toBe(false);
  });
});

it("rounds gas up when it is shown in USDC", () => {
  expect(nativeToUsdcCeil(0n)).toBe(0n);
  expect(nativeToUsdcCeil(1n)).toBe(1n);
  expect(nativeToUsdcCeil(10n ** 12n)).toBe(1n);
  expect(nativeToUsdcCeil(10n ** 12n + 1n)).toBe(2n);
});
it("gives a transaction of a local chain no explorer link", () => {
  expect(explorerTx("0xab", "http://127.0.0.1:8545")).toBeNull();
  expect(explorerTx("0xab", "https://rpc.testnet.arc.io")).toBe("https://explorer.testnet.arc.io/tx/0xab");
});

describe.skipIf(!localChainReady())("on a local chain", () => {
  let chain: LocalChain;
  let owner: Address;
  let vault: Address;
  let ownerWallet: Awaited<ReturnType<LocalChain["wallet"]>>, supplier: typeof ownerWallet, executor: typeof supplier, resolver: typeof supplier;
  /** sends with a fixed amount of gas, so that a refused call reaches the chain and fails there */
  const run = async (action: VaultAction) => {
    const at = { vault: vault ?? null, factory: chain.factory };
    const [call] = buildCalls(at, action);
    const txHash = await ownerWallet.sendTransaction({ to: call!.to, data: call!.data, gas: 5_000_000n });
    await chain.client.waitForTransactionReceipt({ hash: txHash });
    return { txHash, result: await verifyAction(chain.client, { action, signer: owner, ...at, txHash }) };
  };
  beforeAll(async () => {
    chain = await startLocalChain(18_545);
    [ownerWallet, supplier, executor, resolver] = await Promise.all([chain.wallet(), chain.wallet(), chain.wallet(), chain.wallet()]);
    owner = getAddress(ownerWallet.account.address);
    await chain.mint(owner, 10_000_000n);
    const created = await run({ kind: "CREATE_VAULT", owner, executor: executor.account.address, resolver: resolver.account.address });
    if (created.result.status !== "CONFIRMED") throw new Error(JSON.stringify(created.result, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    vault = created.result.vault!;
  }, 60_000);
  afterAll(() => chain?.stop());

  it("accepts a vault only from the factory and with the expected parties", async () => {
    const expected = { owner, executor: executor.account.address, resolver: resolver.account.address };
    expect(await checkVault(chain.client, chain.factory, vault, expected)).toEqual([]);
    expect(await checkVault(chain.client, chain.factory, vault, { ...expected, resolver: owner })).toEqual(["WRONG_RESOLVER"]);
  });

  it("a new vault takes any limit; one from an earlier factory keeps its low ceilings", async () => {
    expect(await readCeilings(chain.client, vault)).toEqual({ maxOrder: NO_CEILING, maxDaily: NO_CEILING, maxPeriod: NO_CEILING, maxLocked: NO_CEILING });
    const low = { maxOrder: 2_000_000n, maxDaily: 4_000_000n, maxPeriod: 8_000_000n, maxLocked: 4_000_000n };
    const factory = await chain.deployFactory(low);
    const action: VaultAction = { kind: "CREATE_VAULT", owner, executor: executor.account.address, resolver: resolver.account.address };
    const [call] = buildCalls({ vault: null, factory }, action);
    const txHash = await ownerWallet.sendTransaction({ to: call!.to, data: call!.data });
    await chain.client.waitForTransactionReceipt({ hash: txHash });
    const made = await verifyAction(chain.client, { action, signer: owner, vault: null, factory, txHash });
    expect(made.status).toBe("CONFIRMED");
    expect(await readCeilings(chain.client, (made as { vault: typeof vault }).vault)).toEqual(low);
  });

  it("follows one order from deposit to payment", async () => {
    for (const a of [
      { kind: "APPROVE_DEPOSIT", amount: "3000000" },
      { kind: "DEPOSIT", amount: "3000000" },
      { kind: "SET_POLICY", maxOrder: CEILINGS.maxOrder.toString(), maxDaily: CEILINGS.maxDaily.toString(), maxPeriod: CEILINGS.maxPeriod.toString(), maxLocked: CEILINGS.maxLocked.toString() },
      { kind: "SET_SUPPLIER", supplier: supplier.account.address, allowed: true },
    ] satisfies VaultAction[]) expect((await run(a)).result.status, a.kind).toBe("CONFIRMED");

    const now = Number((await chain.client.getBlock()).timestamp);
    const salt = id32("salt");
    const times = { authExpiry: now + 3600, confirmDeadline: now + 7200, shipDeadline: now + 14_400, inspectionDeadline: now + 86_400 };
    const id = chainOrderId(vault, "11111111-1111-4111-8111-111111111111", 1, salt);
    const terms = termsHash({
      vault, buyer: owner, supplier: supplier.account.address, orderNumber: "PO-1", revision: 1, contentHash: "ab".repeat(32), amount: 1_500_000n, salt,
      authExpiry: BigInt(times.authExpiry), confirmDeadline: BigInt(times.confirmDeadline), shipDeadline: BigInt(times.shipDeadline), inspectionDeadline: BigInt(times.inspectionDeadline),
    });
    const authorize: VaultAction = { kind: "AUTHORIZE_ORDER", id, supplier: supplier.account.address, amount: "1500000", termsHash: terms, ...times };
    expect(await readCanFund(chain.client, vault, id)).toEqual({ ok: false, reason: "InvalidState" });
    const authorized = await run(authorize);
    expect(authorized.result.status).toBe("CONFIRMED");
    expect(await readCanFund(chain.client, vault, id)).toEqual({ ok: true, reason: null });

    // the same operation does not prove another order, amount or supplier
    const check = (action: VaultAction, over = {}) => verifyAction(chain.client, { action, signer: owner, vault, factory: chain.factory, txHash: authorized.txHash, ...over });
    expect(await check({ ...authorize, amount: "1500001" })).toMatchObject({ status: "NEEDS_REVIEW", reason: "WRONG_CALL" });
    expect(await check({ ...authorize, id: id32("other") })).toMatchObject({ status: "NEEDS_REVIEW" });
    expect(await check(authorize, { signer: supplier.account.address })).toMatchObject({ status: "NEEDS_REVIEW", reason: "WRONG_SIGNER" });
    expect(await check(authorize, { vault: chain.factory })).toMatchObject({ status: "NEEDS_REVIEW" });
    expect(await check(authorize, { txHash: null })).toEqual({ status: "PENDING", reason: "NOT_SEEN" });

    // without a hash the transaction is found by its event, but only the exact call from the exact wallet, and only once
    const find = (action: VaultAction, over = {}) => findTransaction(chain.client, { action, signer: owner, vault, factory: chain.factory, fromBlock: 0n, claimed: new Set<string>(), ...over });
    expect(await find(authorize)).toBe(authorized.txHash);
    expect(await find({ ...authorize, authExpiry: times.authExpiry + 1 })).toBeNull();
    expect(await find({ ...authorize, id: id32("other") })).toBeNull();
    expect(await find(authorize, { signer: supplier.account.address })).toBeNull();
    expect(await find(authorize, { claimed: new Set([authorized.txHash]) })).toBeNull();
    expect(await find({ kind: "APPROVE_DEPOSIT", amount: "3000000" })).toMatch(/^0x/);
    expect(await find({ kind: "APPROVE_DEPOSIT", amount: "3000001" })).toBeNull();
    expect(await find({ kind: "CREATE_VAULT", owner, executor: executor.account.address, resolver: resolver.account.address }, { vault: null })).toMatch(/^0x/);

    const fund: VaultAction = { kind: "FUND_ORDER", id, supplier: supplier.account.address, amount: "1500000" };
    const receipt = await chain.send(executor, vault, fund);
    const plain = { vault, factory: chain.factory, txHash: receipt.transactionHash };
    expect(await verifyAction(chain.client, { action: fund, signer: executor.account.address, ...plain })).toMatchObject({ status: "CONFIRMED" });
    expect(await verifyAction(chain.client, { action: fund, signer: owner, ...plain })).toMatchObject({ status: "NEEDS_REVIEW", reason: "WRONG_SIGNER" });
    expect(await verifyAction(chain.client, { action: { ...fund, id: id32("other") }, signer: executor.account.address, ...plain })).toMatchObject({ status: "NEEDS_REVIEW", reason: "WRONG_CALL" });
    expect((await readVaultState(chain.client, vault))).toMatchObject({ free: "1500000", locked: "1500000", spentToday: "1500000" });

    // later progress does not make an earlier step look wrong
    await chain.send(supplier, vault, { kind: "CONFIRM_ORDER", id });
    await chain.send(supplier, vault, { kind: "MARK_SHIPPED", id, proofHash: id32("proof") });
    expect(await verifyAction(chain.client, { action: fund, signer: executor.account.address, ...plain })).toMatchObject({ status: "CONFIRMED" });
    expect((await run({ kind: "ACCEPT_RECEIPT", id, supplier: supplier.account.address, amount: "1500000" })).result.status).toBe("CONFIRMED");
    expect(await readOrder(chain.client, vault, id)).toMatchObject({ state: "Settled", released: 1_500_000n, refunded: 0n });
  });

  it("calls a transaction failed when the contract refused it", async () => {
    const { result } = await run({ kind: "WITHDRAW", amount: "999000000" });
    expect(result).toMatchObject({ status: "FAILED", reason: "REVERTED" });
  });

  it("keeps a hash that is on no block pending", async () => {
    const input = { action: { kind: "FREEZE" } as VaultAction, signer: owner, vault, factory: chain.factory, txHash: id32("nothing") as Hex };
    expect(await verifyAction(chain.client, input)).toEqual({ status: "PENDING", reason: "NO_RECEIPT" });
  });

  it("the proof lists only what is on the chain, and gives a local transaction no explorer link", async () => {
    const p = await collectProof(chain.client, chain.factory, vault, 0n);
    expect(p.vault).toMatchObject({ address: vault, owner, resolver: resolver.account.address, explorer: null });
    expect(p.events.map((e) => e.event)).toEqual(expect.arrayContaining(["VaultCreated", "Deposited", "OrderFunded"]));
    expect(p.events.every((e) => /^0x[0-9a-f]{64}$/.test(e.transaction) && e.explorer === null)).toBe(true);
    expect(p.orders.length).toBeGreaterThan(0);
    expect(p.orders[0]!.id).toBe(p.events.find((e) => e.order)!.order);
    await expect(collectProof(chain.client, chain.factory, chain.factory, 0n)).rejects.toThrow();
  });
});
