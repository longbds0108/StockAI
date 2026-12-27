import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import type { Actor } from "@/lib/server/auth/actor";
import { circleSimulation, serveCircle, SIM_KEY } from "./circle-sim";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const codeRoute = await import("@/app/api/v1/stores/[storeId]/owner-wallet/code/route");
const connectRoute = await import("@/app/api/v1/stores/[storeId]/owner-wallet/connect/route");
const walletRoute = await import("@/app/api/v1/stores/[storeId]/owner-wallet/route");
const { getDb } = await import("@/lib/server/db");
const { getEnv, resetEnvCacheForTests } = await import("@/lib/server/env");
const { makeStore, makeUser, addMemberDirect } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = (storeId: string) => ({ params: Promise.resolve({ storeId }) });
const post = (path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": randomUUID(), origin: ORIGIN, ...headers }, body: JSON.stringify(body) });
const code = (storeId: string, body: unknown = { deviceId: "device-0001" }, headers = {}) => codeRoute.POST(post(`/api/v1/stores/${storeId}/owner-wallet/code`, body, headers), ctx(storeId));
const connect = (storeId: string, userToken?: string, waiting = false) =>
  connectRoute.POST(post(`/api/v1/stores/${storeId}/owner-wallet/connect`, { waiting }, userToken ? { "x-circle-user-token": userToken } : {}), ctx(storeId)).then((r) => r.json());
const errorOf = async (r: Response) => (await r.json()).error.code;

async function makeArcStore() {
  const { store, owner } = await makeStore("Arc demo");
  await getDb().store.update({ where: { id: store.id }, data: { mode: "ARC_TESTNET" } });
  return { store, owner };
}

// a wallet is only an address here; no chain is needed to link it
const sim = circleSimulation({ wallet: async () => ({ account: privateKeyToAccount(generatePrivateKey()) }), client: {} } as never);
let circle: Awaited<ReturnType<typeof serveCircle>>;
/** The browser and Circle's window: ask for a code, read the email, type it in. */
async function openByEmail(storeId: string, email: string) {
  const { data } = await (await code(storeId)).json();
  return sim.verify(data.deviceToken, data.otpToken, sim.lastCode(email)!)!;
}

const NAMES = ["ENABLE_ARC_TESTNET", "CIRCLE_APP_ID", "CIRCLE_API_KEY", "CIRCLE_API_URL"] as const;
const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
beforeAll(async () => {
  circle = await serveCircle(sim);
  Object.assign(process.env, { ENABLE_ARC_TESTNET: "true", CIRCLE_APP_ID: randomUUID(), CIRCLE_API_KEY: SIM_KEY, CIRCLE_API_URL: circle.url });
  resetEnvCacheForTests();
});
afterAll(() => {
  circle.stop();
  for (const k of NAMES) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  resetEnvCacheForTests();
});
beforeEach(() => {
  session.actor = null;
});

describe("owner wallet by email code (simulated Circle)", () => {
  it("creates a wallet the first time, and the same email opens the same wallet afterwards", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    const auth = await openByEmail(store.id, owner.email!.toLowerCase());
    const first = await connect(store.id, auth.userToken);
    expect(first.data.status).toBe("CONFIRM");
    // nothing exists before the owner has confirmed it
    expect((await connect(store.id, auth.userToken, true)).data).toEqual({ status: "WAIT" });
    expect(await sim.confirm(first.data.challengeId, auth)).toBe(true);
    const ready = (await connect(store.id, auth.userToken, true)).data;
    expect(ready).toMatchObject({ status: "READY", wallet: { provider: "CIRCLE_USER_CONTROLLED", chainId: 5042002, accountType: "EOA", address: expect.stringMatching(/^0x[0-9a-f]{40}$/) } });

    const again = await openByEmail(store.id, owner.email!.toLowerCase());
    expect((await connect(store.id, again.userToken)).data.wallet.address).toBe(ready.wallet.address);
    expect(await getDb().ownerWallet.count({ where: { storeId: store.id } })).toBe(1);
    expect(await getDb().auditEvent.count({ where: { storeId: store.id, action: "wallet.link" } })).toBe(1);
    const read = await walletRoute.GET(new Request(`${ORIGIN}/api/v1/stores/${store.id}/owner-wallet`), ctx(store.id));
    expect((await read.json()).data.address).toBe(ready.wallet.address);
  });

  it("sends the code to the signed-in owner's own email, whatever the request says, and stores no code or token", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    const res = await code(store.id, { deviceId: "device-0001", email: "somebody@else.test" });
    const { data } = await res.json();
    expect(sim.requests.at(-1)).toMatchObject({ path: "/users/email/token", body: { email: owner.email!.toLowerCase() } });
    const auth = sim.verify(data.deviceToken, data.otpToken, sim.lastCode(owner.email!.toLowerCase())!)!;
    await connect(store.id, auth.userToken);
    const kept = JSON.stringify(await getDb().idempotencyRecord.findMany({ where: { userId: owner.userId } }));
    for (const secret of [data.deviceToken, data.otpToken, auth.userToken, auth.encryptionKey]) expect(kept).not.toContain(secret);
  });

  it("asks for a new code when the session is missing, invented or over", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    expect((await connect(store.id)).error.code).toBe("WALLET_SESSION_EXPIRED");
    expect((await connect(store.id, "invented")).error.code).toBe("WALLET_SESSION_EXPIRED");
    const auth = await openByEmail(store.id, owner.email!.toLowerCase());
    sim.endSession(auth.userToken);
    expect((await connect(store.id, auth.userToken)).error.code).toBe("WALLET_SESSION_EXPIRED");
    expect(await getDb().ownerWallet.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("says that the email part is not set up when Circle has no mail server, instead of asking to try later", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    try {
      for (const refusal of [155150, 155151, 155138, 155155]) {
        sim.refuseMail(refusal);
        expect(await errorOf(await code(store.id)), String(refusal)).toBe("WALLET_EMAIL_FAILED");
      }
    } finally {
      sim.refuseMail(null);
    }
    expect((await code(store.id)).status).toBe(200);
  });

  it("limits how many codes one person can have sent", async () => {
    const { store, owner } = await makeArcStore();
    session.actor = owner;
    for (let i = 0; i < 10; i++) expect((await code(store.id)).status).toBe(200);
    expect(await errorOf(await code(store.id))).toBe("RATE_LIMITED");
  });

  it("is only for the owner of an Arc Testnet store, same-origin, and fails closed without Circle's settings", async () => {
    const vnd = await makeStore("VND store");
    session.actor = vnd.owner;
    expect(await errorOf(await code(vnd.store.id))).toBe("ARC_ONLY");

    const arc = await makeArcStore();
    session.actor = await addMemberDirect(arc.store.id, "MANAGER");
    expect((await code(arc.store.id)).status).toBe(403);
    expect((await walletRoute.GET(new Request(`${ORIGIN}/api/v1/stores/${arc.store.id}/owner-wallet`), ctx(arc.store.id))).status).toBe(403);
    session.actor = await makeUser("stranger");
    expect((await code(arc.store.id)).status).toBe(404);

    session.actor = arc.owner;
    expect((await code(arc.store.id, { deviceId: "device-0001" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await code(arc.store.id, { deviceId: "../x" })).status).toBe(422);
    process.env.CIRCLE_API_KEY = "";
    resetEnvCacheForTests();
    try {
      expect(await errorOf(await code(arc.store.id))).toBe("FEATURE_DISABLED");
    } finally {
      process.env.CIRCLE_API_KEY = SIM_KEY;
      resetEnvCacheForTests();
    }
  });

  it("the database only accepts plain Arc Testnet accounts", async () => {
    const { store, owner } = await makeArcStore();
    const base = { storeId: store.id, userId: owner.userId, circleWalletId: "w", address: `0x${"1".repeat(40)}`, chainId: 5042002, accountType: "EOA" };
    await expect(getDb().ownerWallet.create({ data: { ...base, chainId: 1 } })).rejects.toThrow();
    await expect(getDb().ownerWallet.create({ data: { ...base, accountType: "SCA" } })).rejects.toThrow();
    await expect(getDb().ownerWallet.create({ data: { ...base, address: "0x1234" } })).rejects.toThrow();
  });

  it("refuses a production key, another address than Circle's, and the executor's secret on a hosted web app", () => {
    const attempt = (over: Record<string, string>) => {
      const before = { ...process.env };
      Object.assign(process.env, over);
      resetEnvCacheForTests();
      try {
        getEnv();
        return "accepted";
      } catch (e) {
        return (e as Error).message;
      } finally {
        for (const k of Object.keys(over)) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k];
        resetEnvCacheForTests();
      }
    };
    expect(attempt({ CIRCLE_API_KEY: "LIVE_API_KEY:a:b" })).toMatch(/testnet key/);
    expect(attempt({ CIRCLE_API_URL: "https://api.circle.com.evil.example" })).toMatch(/CIRCLE_API_URL/);
    const secret = attempt({ VERCEL: "1", CIRCLE_ENTITY_SECRET: "ab".repeat(32) });
    expect(secret).toMatch(/CIRCLE_ENTITY_SECRET/);
    expect(secret).not.toContain("abab");
  });
});
