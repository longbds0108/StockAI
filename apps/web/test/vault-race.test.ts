import { randomUUID } from "node:crypto";
import type { Address, Hex } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCalls, type VaultAction } from "@stockai/chain";
import { settleOperation } from "@stockai/chain/db";
import { localChainReady, startLocalChain, type LocalChain } from "@stockai/chain/testing";
import type { Db } from "@stockai/db";
import { outcomeKey } from "@/lib/i18n/chain";
import { getDb } from "@/lib/server/db";
import { makeStore } from "./factories";
import { roleDb } from "./role-db";

// The page and the payment worker look up the same sent request. Each side has its own connection with the rights its
// role has in production. The contracts are real, the chain is on this computer: no evidence of Arc Testnet.

/** Lets nobody through before everybody has arrived. */
function meetingOf(people: number) {
  let arrived = 0;
  let open = () => {};
  const all = new Promise<void>((r) => { open = r; });
  return () => { if (++arrived === people) open(); return all; };
}
/** The same connection; it waits right before it writes a vault, when everything that is read first has been read. */
const beforeWriting = (db: Db, wait: () => Promise<void>) =>
  db.$extends({ query: { chainVault: {
    async create({ args, query }) { await wait(); return query(args); },
    async createMany({ args, query }) { await wait(); return query(args); },
  } } }) as unknown as Db;

describe.skipIf(!localChainReady())("two sides settle the creation of one vault", () => {
  let chain: LocalChain;
  let web: Db, worker: Db;
  let executor: Address, resolver: Address;

  beforeAll(async () => {
    chain = await startLocalChain(18_549);
    [executor, resolver] = (await Promise.all([chain.wallet(), chain.wallet()])).map((w) => w.account.address) as [Address, Address];
    web = await roleDb("stockai_web");
    worker = await roleDb("stockai_payments");
  }, 60_000);
  afterAll(async () => {
    chain?.stop();
    await Promise.all([web?.$disconnect(), worker?.$disconnect()]);
  });

  type Wallet = Awaited<ReturnType<LocalChain["wallet"]>>;
  const creation = (owner: Wallet): VaultAction => ({ kind: "CREATE_VAULT", owner: owner.account.address, executor, resolver });
  /** the owner's wallet creates a vault on the chain */
  async function createOnChain(owner: Wallet) {
    const [call] = buildCalls({ vault: null, factory: chain.factory }, creation(owner));
    const hash = await owner.sendTransaction({ to: call!.to, data: call!.data });
    await chain.client.waitForTransactionReceipt({ hash });
    return hash;
  }
  /** a request that was sent and whose result nobody has stored yet */
  async function sentRequest(owner: Wallet, txHash: Hex | null = null) {
    const { store, owner: person } = await makeStore("Race store");
    const op = await getDb().chainOperation.create({ data: {
      storeId: store.id, kind: "CREATE_VAULT", signer: "OWNER", signerAddress: owner.account.address.toLowerCase(), calls: buildCalls({ vault: null, factory: chain.factory }, creation(owner)),
      summary: { action: creation(owner) }, payloadHash: randomUUID().replaceAll("-", "").repeat(2), state: "SUBMITTED", submittedAt: new Date(), txHash, createdBy: person.userId,
    } });
    return { storeId: store.id, id: op.id };
  }
  const settle = (db: Db, id: string) => settleOperation(db, chain.client, id, chain.factory);
  const vaultsOf = (storeId: string) => getDb().chainVault.findMany({ where: { storeId } });
  const auditOf = async (id: string) => (await getDb().auditEvent.findMany({ where: { resourceId: id, actorType: "SYSTEM" } })).map((a) => a.action);

  it("uses the two roles of production", async () => {
    for (const [db, role] of [[web, "stockai_web"], [worker, "stockai_payments"]] as const) {
      expect(await db.$queryRaw`SELECT current_user::text AS "user"`).toEqual([{ user: role }]);
    }
    // neither may take a vault away again
    await expect(web.chainVault.deleteMany()).rejects.toThrow(/permission denied/);
    await expect(worker.chainVault.deleteMany()).rejects.toThrow(/permission denied/);
  });

  it("both at the same moment: one vault, one audit entry, and both are told it is confirmed", async () => {
    const owner = await chain.wallet();
    const { id, storeId } = await sentRequest(owner);
    const txHash = await createOnChain(owner);
    const wait = meetingOf(2);

    const results = await Promise.allSettled([settle(beforeWriting(web, wait), id), settle(beforeWriting(worker, wait), id)]);

    expect(results.map((r) => (r.status === "fulfilled" ? r.value.state : String((r.reason as { code?: string }).code)))).toEqual(["CONFIRMED", "CONFIRMED"]);
    const vaults = await vaultsOf(storeId);
    expect(vaults).toHaveLength(1);
    expect(vaults[0]!.deploymentTx).toBe(txHash.toLowerCase());
    for (const r of results) expect(r).toMatchObject({ value: { vaultId: vaults[0]!.id, txHash: txHash.toLowerCase(), lastError: null } });
    expect(await auditOf(id)).toEqual(["chain.confirmed"]);
    // asked again later: nothing is added
    expect((await settle(web, id)).state).toBe("CONFIRMED");
    expect(await vaultsOf(storeId)).toHaveLength(1);
    expect(await auditOf(id)).toEqual(["chain.confirmed"]);
  });

  it.each([["the page", () => web], ["the payment worker", () => worker]] as const)("%s: a store that already has another vault is put before a person", async (_who, side) => {
    const owner = await chain.wallet();
    const first = await sentRequest(owner);
    await createOnChain(owner);
    expect((await settle(getDb(), first.id)).state).toBe("CONFIRMED");
    const [kept] = await vaultsOf(first.storeId);

    // a second creation of the same store, by another wallet, so the chain holds a second vault
    const other = await chain.wallet();
    const again = await sentRequest(other);
    const second = await getDb().chainOperation.findUniqueOrThrow({ where: { id: again.id } });
    const { id: _id, storeId: _s, createdAt: _c, updatedAt: _u, ...same } = second;
    const op = await getDb().chainOperation.create({ data: { ...same, storeId: first.storeId, calls: second.calls!, summary: second.summary! } });
    await createOnChain(other);

    expect(await settle(side(), op.id)).toMatchObject({ state: "NEEDS_REVIEW", lastError: "STORE_HAS_ANOTHER_VAULT", vaultId: null });
    expect(await vaultsOf(first.storeId)).toEqual([kept]);
    expect(await auditOf(op.id)).toEqual(["chain.needs_review"]);
  });

  it.each([["the page", () => web], ["the payment worker", () => worker]] as const)("%s: a vault that belongs to another store is put before a person", async (_who, side) => {
    const owner = await chain.wallet();
    const first = await sentRequest(owner);
    const txHash = await createOnChain(owner);
    expect((await settle(getDb(), first.id)).state).toBe("CONFIRMED");
    const [kept] = await vaultsOf(first.storeId);

    const stranger = await sentRequest(owner, txHash.toLowerCase() as Hex);
    expect(await settle(side(), stranger.id)).toMatchObject({ state: "NEEDS_REVIEW", lastError: "VAULT_OF_ANOTHER_STORE", vaultId: null });
    expect(await vaultsOf(stranger.storeId)).toEqual([]);
    expect(await vaultsOf(first.storeId)).toEqual([kept]);
    expect(await auditOf(stranger.id)).toEqual(["chain.needs_review"]);
  });

  it("the screen asks to check first, it does not say that nothing happened", () => {
    for (const reason of ["STORE_HAS_ANOTHER_VAULT", "VAULT_OF_ANOTHER_STORE"]) expect(outcomeKey(reason)).toBe("chain.err.MISMATCH");
  });
});
