import { randomUUID } from "node:crypto";
import { P256, PublicKey, Signature, WebAuthnP256 } from "ox";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const challengeRoute = await import("@/app/api/v1/stores/[storeId]/owner-wallet/challenge/route");
const linkRoute = await import("@/app/api/v1/stores/[storeId]/owner-wallet/link/route");
const walletRoute = await import("@/app/api/v1/stores/[storeId]/owner-wallet/route");
const { getDb } = await import("@/lib/server/db");
const { resetEnvCacheForTests } = await import("@/lib/server/env");
const { computeModularAddress, readUsdcBalance, resetRpcCheckForTests } = await import("@/lib/server/circle/modular");
const { makeStore, makeUser, addMemberDirect } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = (storeId: string) => ({ params: Promise.resolve({ storeId }) });
const post = (path: string, body: unknown = {}, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": randomUUID(), origin },
    body: JSON.stringify(body),
  });
const get = (path: string) => new Request(`${ORIGIN}${path}`, { headers: { origin: ORIGIN } });

/** A software passkey: a real P-256 key that signs real WebAuthn assertions. */
function makePasskey() {
  const { privateKey, publicKey } = P256.createKeyPair();
  return {
    id: Buffer.from(randomUUID()).toString("base64url"),
    publicKey: PublicKey.toHex(publicKey, { includePrefix: false }),
    sign(challenge: `0x${string}`, opts: { origin?: string; rpId?: string } = {}) {
      const { payload, metadata } = WebAuthnP256.getSignPayload({ challenge, origin: opts.origin ?? ORIGIN, rpId: opts.rpId ?? "localhost" });
      const signature = Signature.toHex(P256.sign({ payload, privateKey, hash: true }));
      return { signature, webauthn: metadata };
    },
  };
}

async function makeArcStore() {
  const { store, owner } = await makeStore("Arc demo");
  await getDb().store.update({ where: { id: store.id }, data: { mode: "ARC_TESTNET" } });
  return { store, owner };
}

/** Runs the browser side of the flow: challenge, passkey signature, link. */
async function link(storeId: string, pk = makePasskey(), over: Record<string, unknown> = {}, signOpts = {}) {
  const ch = await (await challengeRoute.POST(post(`/api/v1/stores/${storeId}/owner-wallet/challenge`), ctx(storeId))).json();
  const address = await computeModularAddress(pk.id, pk.publicKey);
  const signed = pk.sign(ch.data.challenge, signOpts);
  const body = { credentialId: pk.id, publicKey: pk.publicKey, address, nonce: ch.data.nonce, expiresAt: ch.data.expiresAt, ...signed, ...over };
  return linkRoute.POST(post(`/api/v1/stores/${storeId}/owner-wallet/link`, body), ctx(storeId));
}

const saved = { ...process.env };
beforeAll(() => {
  process.env.ENABLE_ARC_TESTNET = "true";
  process.env.CIRCLE_CLIENT_KEY = "TEST_CLIENT_KEY:unit-test-only";
  resetEnvCacheForTests();
});
afterAll(() => {
  for (const k of ["ENABLE_ARC_TESTNET", "CIRCLE_CLIENT_KEY", "ARC_RPC_URL"]) process.env[k] = saved[k];
  resetEnvCacheForTests();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  session.actor = null;
});

describe("address derivation", () => {
  it("is deterministic per passkey, offline, and differs between passkeys", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const a = makePasskey();
    const b = makePasskey();
    const addrA = await computeModularAddress(a.id, a.publicKey);
    expect(addrA).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(await computeModularAddress(a.id, a.publicKey)).toBe(addrA);
    expect(await computeModularAddress(b.id, b.publicKey)).not.toBe(addrA);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("owner wallet link (Circle Modular Wallet, passkey)", () => {
  it("links the wallet derived from the passkey, once, with an audit event", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    const pk = makePasskey();
    const res = await link(store.id, pk);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({ provider: "CIRCLE_MODULAR", chainId: 5042002, accountType: "MSCA", credentialId: pk.id });
    expect(data.address).toBe(await computeModularAddress(pk.id, pk.publicKey));

    expect((await link(store.id, pk)).status).toBe(200); // same passkey again: no new row, no new audit
    expect(await getDb().chainWalletRef.count({ where: { storeId: store.id } })).toBe(1);
    expect(await getDb().auditEvent.count({ where: { storeId: store.id, action: "wallet.link" } })).toBe(1);

    const read = await walletRoute.GET(get(`/api/v1/stores/${store.id}/owner-wallet`), ctx(store.id));
    expect((await read.json()).data.address).toBe(data.address);
  });

  it("rejects an address that does not come from the passkey", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    const res = await link(store.id, makePasskey(), { address: "0x1111111111111111111111111111111111111111" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("WALLET_ADDRESS_MISMATCH");
    expect(await getDb().chainWalletRef.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("rejects a signature from another passkey, another origin, another rpId, or a forged challenge", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    const victim = makePasskey();
    const attacker = makePasskey();

    // claim the victim's public key but sign with another key
    const ch = await (await challengeRoute.POST(post(`/api/v1/stores/${store.id}/owner-wallet/challenge`), ctx(store.id))).json();
    const forged = attacker.sign(ch.data.challenge);
    const r1 = await linkRoute.POST(
      post(`/api/v1/stores/${store.id}/owner-wallet/link`, {
        credentialId: victim.id,
        publicKey: victim.publicKey,
        address: await computeModularAddress(victim.id, victim.publicKey),
        nonce: ch.data.nonce,
        expiresAt: ch.data.expiresAt,
        ...forged,
      }),
      ctx(store.id),
    );
    expect((await r1.json()).error.code).toBe("PASSKEY_INVALID");

    expect((await (await link(store.id, makePasskey(), {}, { origin: "https://evil.example" })).json()).error.code).toBe("PASSKEY_INVALID");
    expect((await (await link(store.id, makePasskey(), {}, { rpId: "evil.example" })).json()).error.code).toBe("PASSKEY_INVALID");
    expect((await (await link(store.id, makePasskey(), { nonce: "0".repeat(32) })).json()).error.code).toBe("PASSKEY_INVALID");
    expect((await (await link(store.id, makePasskey(), { expiresAt: Date.now() - 1 })).json()).error.code).toBe("PASSKEY_INVALID");
    expect(await getDb().chainWalletRef.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("a challenge is bound to the user and store it was issued for", async () => {
    const a = await makeArcStore();
    const b = await makeArcStore();
    session.actor = a.owner;
    const ch = await (await challengeRoute.POST(post(`/api/v1/stores/${a.store.id}/owner-wallet/challenge`), ctx(a.store.id))).json();
    const pk = makePasskey();
    const body = {
      credentialId: pk.id,
      publicKey: pk.publicKey,
      address: await computeModularAddress(pk.id, pk.publicKey),
      nonce: ch.data.nonce,
      expiresAt: ch.data.expiresAt,
      ...pk.sign(ch.data.challenge),
    };
    session.actor = b.owner;
    const res = await linkRoute.POST(post(`/api/v1/stores/${b.store.id}/owner-wallet/link`, body), ctx(b.store.id));
    expect((await res.json()).error.code).toBe("PASSKEY_INVALID");
  });

  it("is only for the owner of an Arc Testnet store, same-origin, and fails closed without a client key", async () => {
    const vnd = await makeStore("VND store");
    session.actor = vnd.owner;
    const r1 = await challengeRoute.POST(post(`/api/v1/stores/${vnd.store.id}/owner-wallet/challenge`), ctx(vnd.store.id));
    expect((await r1.json()).error.code).toBe("ARC_ONLY");

    const arc = await makeArcStore();
    session.actor = await addMemberDirect(arc.store.id, "MANAGER");
    expect((await challengeRoute.POST(post(`/api/v1/stores/${arc.store.id}/owner-wallet/challenge`), ctx(arc.store.id))).status).toBe(403);
    expect((await walletRoute.GET(get(`/api/v1/stores/${arc.store.id}/owner-wallet`), ctx(arc.store.id))).status).toBe(403);

    session.actor = await makeUser("stranger");
    expect((await challengeRoute.POST(post(`/api/v1/stores/${arc.store.id}/owner-wallet/challenge`), ctx(arc.store.id))).status).toBe(404);

    session.actor = arc.owner;
    expect((await challengeRoute.POST(post(`/api/v1/stores/${arc.store.id}/owner-wallet/challenge`, {}, "https://evil.example"), ctx(arc.store.id))).status).toBe(403);

    process.env.CIRCLE_CLIENT_KEY = "";
    resetEnvCacheForTests();
    try {
      const r = await challengeRoute.POST(post(`/api/v1/stores/${arc.store.id}/owner-wallet/challenge`), ctx(arc.store.id));
      expect((await r.json()).error.code).toBe("FEATURE_DISABLED");
    } finally {
      process.env.CIRCLE_CLIENT_KEY = "TEST_CLIENT_KEY:unit-test-only";
      resetEnvCacheForTests();
    }
  });

  it("the database only accepts Arc Testnet passkey wallet refs", async () => {
    const { store, owner } = await makeArcStore();
    const pk = makePasskey();
    const base = {
      storeId: store.id,
      userId: owner.userId,
      role: "OWNER" as const,
      provider: "CIRCLE_MODULAR",
      providerWalletId: "0x1111111111111111111111111111111111111111",
      address: "0x1111111111111111111111111111111111111111",
      chainId: 5042002,
      accountType: "MSCA",
      credentialId: pk.id,
      publicKey: pk.publicKey,
    };
    await expect(getDb().chainWalletRef.create({ data: { ...base, chainId: 1 } })).rejects.toThrow();
    await expect(getDb().chainWalletRef.create({ data: { ...base, provider: "CIRCLE_USER_CONTROLLED" } })).rejects.toThrow();
    await expect(getDb().chainWalletRef.create({ data: { ...base, publicKey: "0x1234" } })).rejects.toThrow();
  });
});

describe("USDC balance (read-only RPC)", () => {
  function fakeRpc(chainId: number, balance: bigint) {
    const calls: { method: string; to?: string }[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const req = JSON.parse(String(init.body));
      const one = (r: { id: number; method: string; params: { to?: string }[] }) => {
        calls.push({ method: r.method, to: r.params?.[0]?.to });
        if (r.method === "eth_chainId") return { jsonrpc: "2.0", id: r.id, result: `0x${chainId.toString(16)}` };
        if (r.method === "eth_call") return { jsonrpc: "2.0", id: r.id, result: `0x${balance.toString(16).padStart(64, "0")}` };
        return { jsonrpc: "2.0", id: r.id, error: { code: -32601, message: "no" } };
      };
      const out = Array.isArray(req) ? req.map(one) : one(req);
      return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
    });
    return calls;
  }

  it("reads balanceOf on the Arc Testnet USDC contract with 6 decimals", async () => {
    process.env.ARC_RPC_URL = "https://rpc.example.test";
    resetEnvCacheForTests();
    resetRpcCheckForTests();
    const calls = fakeRpc(5042002, 12_345_678n);
    expect(await readUsdcBalance("0x1111111111111111111111111111111111111111")).toBe("12.345678");
    expect(calls.find((c) => c.method === "eth_call")?.to?.toLowerCase()).toBe("0x3600000000000000000000000000000000000000");
    vi.unstubAllGlobals();
  });

  it("refuses an RPC endpoint that is not Arc Testnet", async () => {
    process.env.ARC_RPC_URL = "https://rpc.example.test";
    resetEnvCacheForTests();
    resetRpcCheckForTests();
    fakeRpc(1, 5n);
    await expect(readUsdcBalance("0x1111111111111111111111111111111111111111")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    vi.unstubAllGlobals();
  });
});
