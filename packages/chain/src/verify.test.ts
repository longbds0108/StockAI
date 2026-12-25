import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import { buildCalls, chainOrderId, CEILINGS, checkVault, explorerTx, nativeToUsdcCeil, OWNER_KINDS, readCanFund, readOrder, readVaultState, sameCalls, termsHash, USDC, verifyAction, type VaultAction } from "./index";
import { collectProof } from "./proof";
import { localChainReady, startLocalChain, type LocalChain } from "./testing";

const id32 = (s: string) => keccak256(toHex(s));

describe("calls", () => {
  const target = { vault: "0x1111111111111111111111111111111111111111", factory: "0x2222222222222222222222222222222222222222" };
  it("go only to USDC, the vault or the factory, and carry no value", () => {
    const deposit = buildCalls(target, { kind: "DEPOSIT", amount: "5" });
    expect(deposit.map((c) => c.to.toLowerCase())).toEqual([USDC, target.vault]);
    expect(Object.keys(deposit[0]!).sort()).toEqual(["data", "to"]);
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
  const owner = getAddress("0x00000000000000000000000000000000000a11ce");
  let vault: Address;
  let supplier: Awaited<ReturnType<LocalChain["wallet"]>>, executor: typeof supplier, resolver: typeof supplier;
  const run = async (action: VaultAction, sender = owner) => {
    const { userOpHash } = await chain.ownerSends(sender, buildCalls({ vault: vault ?? null, factory: chain.factory }, action));
    return { userOpHash, result: await verifyAction(chain.client, { action, via: "USER_OPERATION", signer: owner, vault: vault ?? null, factory: chain.factory, txHash: null, userOpHash }) };
  };
  beforeAll(async () => {
    chain = await startLocalChain(18_545);
    [supplier, executor, resolver] = await Promise.all([chain.wallet(), chain.wallet(), chain.wallet()]);
    await chain.makeOwner(owner);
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

  it("follows one order from deposit to payment", async () => {
    for (const a of [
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
    const check = (action: VaultAction, over = {}) => verifyAction(chain.client, { action, via: "USER_OPERATION", signer: owner, vault, factory: chain.factory, txHash: null, userOpHash: authorized.userOpHash, ...over });
    expect(await check({ ...authorize, amount: "1500001" })).toMatchObject({ status: "NEEDS_REVIEW", reason: "EVENT_MISSING:OrderAuthorized" });
    expect(await check({ ...authorize, id: id32("other") })).toMatchObject({ status: "NEEDS_REVIEW" });
    expect(await check(authorize, { signer: supplier.account.address })).toMatchObject({ status: "NEEDS_REVIEW", reason: "WRONG_SIGNER" });
    expect(await check(authorize, { vault: chain.factory })).toMatchObject({ status: "NEEDS_REVIEW" });
    expect(await check(authorize, { userOpHash: id32("never sent") })).toEqual({ status: "PENDING", reason: "NOT_SEEN" });

    const fund: VaultAction = { kind: "FUND_ORDER", id, supplier: supplier.account.address, amount: "1500000" };
    const receipt = await chain.send(executor, vault, fund);
    const plain = { via: "TRANSACTION" as const, vault, factory: chain.factory, userOpHash: null, txHash: receipt.transactionHash };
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

  it("calls an operation failed when the bundle succeeded but the operation inside did not", async () => {
    const { result } = await run({ kind: "WITHDRAW", amount: "999000000" });
    expect(result).toMatchObject({ status: "FAILED", reason: "OPERATION_REVERTED" });
  });

  it("keeps a hash that is on no block pending", async () => {
    const input = { action: { kind: "FREEZE" } as VaultAction, via: "TRANSACTION" as const, signer: owner, vault, factory: chain.factory, userOpHash: null, txHash: id32("nothing") as Hex };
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
