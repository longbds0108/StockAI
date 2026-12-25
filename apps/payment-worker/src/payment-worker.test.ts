import { createServer, type Server } from "node:http";
import { generateKeyPairSync } from "node:crypto";
import { forEachAlone } from "./each";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildCalls, vaultAbi, type VaultAction } from "@stockai/chain";
import { encodeFunctionData } from "viem";
import { ExecutorRefused } from "@stockai/chain/fund";
import { circleExecutor } from "./circle";
import { FORBIDDEN_SECRETS, readConfig } from "./config";
import { setEnvValue, setupProblem } from "./setup";

const A = "0x1111111111111111111111111111111111111111", B = "0x2222222222222222222222222222222222222222", VAULT = "0x3333333333333333333333333333333333333333";
const owner = (a: VaultAction) => buildCalls({ vault: VAULT, factory: A }, a).at(-1)!.data;
const SECRET = "ab".repeat(32);
const base = { DATABASE_URL: "postgresql://p:pw-value@h/db", ENABLE_ARC_TESTNET: "true", ARC_FACTORY_ADDRESS: A, ARC_EXECUTOR_ADDRESS: B };
const circle = { CIRCLE_API_KEY: "TEST_API_KEY:id:key-value", CIRCLE_ENTITY_SECRET: SECRET, CIRCLE_EXECUTOR_WALLET_ID: "w1" };
const hosted = { ...base, ...circle, RAILWAY_ENVIRONMENT_NAME: "production", PORT: "8080" };

describe("payment worker configuration", () => {
  it("runs hosted with Circle, and without credentials as an indexer", () => {
    expect(readConfig(hosted)).toMatchObject({ hosted: true, healthPort: 8080, signer: { kind: "circle", walletId: "w1" } });
    expect(readConfig(base).signer).toBeNull();
  });

  it.each(FORBIDDEN_SECRETS)("refuses to run hosted next to %s", (name) => {
    expect(() => readConfig({ ...hosted, [name]: "top-secret" })).toThrow(name);
  });

  it("refuses a production key, a plain http address, a local chain when hosted, and half a set of credentials, and prints no value", () => {
    const cases: [Record<string, string | undefined>, RegExp][] = [
      [{ ...hosted, CIRCLE_API_KEY: "LIVE_API_KEY:id:key-value" }, /testnet key/],
      [{ ...hosted, ARC_RPC_URL: "http://rpc.example" }, /https/],
      [{ ...hosted, ARC_RPC_URL: "http://127.0.0.1:8545" }, /local chain|https/],
      [{ ...hosted, LOCAL_EXECUTOR_KEY: `0x${SECRET}` }, /only for a chain on this computer/],
      [{ ...hosted, CIRCLE_ENTITY_SECRET: undefined }, /together/],
      [{ ...hosted, CIRCLE_ENTITY_SECRET: "short-value" }, /64 hex/],
      [{ ...hosted, ENABLE_ARC_TESTNET: "false" }, /ENABLE_ARC_TESTNET/],
      [{ ...hosted, ARC_FACTORY_ADDRESS: "" }, /ARC_FACTORY_ADDRESS/],
    ];
    for (const [env, re] of cases) {
      let msg = "";
      try {
        readConfig(env);
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg).toMatch(re);
      expect(msg).not.toMatch(/key-value|pw-value|short-value|abab/);
    }
  });
});

describe("Circle adapter, against a stand-in for Circle's server", () => {
  let server: Server, baseUrl: string;
  const seen: { method: string; url: string; body: Record<string, unknown> }[] = [];
  let wallet = { id: "w1", address: B, blockchain: "ARC-TESTNET", accountType: "EOA" };
  let answer: { status: number; body: unknown };
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const open = () => circleExecutor({ apiKey: circle.CIRCLE_API_KEY, entitySecret: SECRET, walletId: "w1", expectedAddress: B, baseUrl });
  const fund = encodeFunctionData({ abi: vaultAbi, functionName: "fundOrder", args: [`0x${"01".repeat(32)}`] });

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const url = req.url ?? "";
        seen.push({ method: req.method!, url, body: raw ? JSON.parse(raw) : {} });
        const out = url.includes("publicKey") ? { status: 200, body: { data: { publicKey } } } : url.includes("/wallets/") ? { status: 200, body: { data: { wallet } } } : answer;
        res.writeHead(out.status, { "content-type": "application/json" });
        res.end(JSON.stringify(out.body));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => void server.close());
  beforeEach(() => {
    seen.length = 0;
    wallet = { id: "w1", address: B, blockchain: "ARC-TESTNET", accountType: "EOA" };
    answer = { status: 201, body: { data: { id: "tx-1", state: "INITIATED" } } };
  });

  it("sends fundOrder with our key as the idempotency key, and never the entity secret itself", async () => {
    const ex = await open();
    const key = "5f0c6a5e-6d0a-4c1e-9f7b-0d1c2b3a4e5f";
    expect(await ex.submit({ to: VAULT, data: fund }, key)).toEqual({ providerId: "tx-1" });
    const post = seen.find((r) => r.method === "POST")!;
    expect(post.body).toMatchObject({ walletId: "w1", contractAddress: VAULT, callData: fund, idempotencyKey: key });
    expect(JSON.stringify(seen)).not.toContain(SECRET);
  });

  it("refuses every other call before Circle hears of it", async () => {
    const ex = await open();
    seen.length = 0;
    for (const data of [owner({ kind: "WITHDRAW", amount: "1" }), owner({ kind: "FREEZE" }), owner({ kind: "SET_SUPPLIER", supplier: A, allowed: true })]) {
      await expect(ex.submit({ to: VAULT, data }, "k")).rejects.toThrow(ExecutorRefused);
    }
    await expect(ex.submit({ to: VAULT, data: "0xdeadbeef" }, "k")).rejects.toThrow();
    expect(seen).toEqual([]);
  });

  it("a clear no is a refusal; a server error or an unclear answer may have been accepted", async () => {
    const ex = await open();
    const call = { to: VAULT, data: fund } as const;
    answer = { status: 400, body: { code: 155201, message: "bad request" } };
    await expect(ex.submit(call, "k")).rejects.toThrow(ExecutorRefused);
    for (const status of [401, 429, 500]) {
      answer = { status, body: { code: 1, message: "later" } };
      const e = await ex.submit(call, "k").then(() => null, (x: Error) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(ExecutorRefused);
      expect(e!.message).not.toMatch(/key-value|abab/);
    }
  }, 60_000);

  it("does not start with a wallet on another network, a smart wallet, or another address", async () => {
    wallet = { ...wallet, blockchain: "ETH-SEPOLIA" };
    await expect(open()).rejects.toThrow(/not ARC-TESTNET/);
    wallet = { ...wallet, blockchain: "ARC-TESTNET", accountType: "SCA" };
    await expect(open()).rejects.toThrow(/EOA/);
    wallet = { ...wallet, accountType: "EOA", address: A };
    await expect(open()).rejects.toThrow(/not the address/);
  });
});

describe("executor setup", () => {
  it("changes one line of .env and leaves the rest alone", () => {
    const text = "A=1\nCIRCLE_ENTITY_SECRET=\n# note\nB=2\n";
    expect(setEnvValue(text, "CIRCLE_ENTITY_SECRET", SECRET)).toBe(`A=1\nCIRCLE_ENTITY_SECRET=${SECRET}\n# note\nB=2\n`);
    expect(setEnvValue("A=1", "B", "x")).toBe("A=1\nB=x\n");
    expect(setEnvValue("XA=1\n", "A", "2")).toBe("XA=1\nA=2\n");
    expect(() => setEnvValue("", "A", "1\nB=2")).toThrow();
  });

  it("asks for a testnet key and never replaces a wallet that is there", () => {
    expect(setupProblem({})).toMatch(/not in \.env/);
    expect(setupProblem({ CIRCLE_API_KEY: "LIVE_API_KEY:x" })).toMatch(/testnet/);
    expect(setupProblem({ CIRCLE_API_KEY: "TEST_API_KEY:x" })).toBeNull();
    expect(setupProblem({ CIRCLE_API_KEY: "TEST_API_KEY:x", CIRCLE_EXECUTOR_WALLET_ID: "w" })).toMatch(/already/);
  });
});

describe("one bad vault", () => {
  it("does not stop the others, is reported once, and a dead network stops the round", async () => {
    const done: string[] = [], bad: string[] = [];
    const work = async (id: string) => {
      if (id === "b") throw new Error("no contract here");
      done.push(id);
    };
    const opts = { alive: async () => undefined, report: (id: string) => void bad.push(id) };
    await forEachAlone(["a", "b", "c"], work, opts);
    await forEachAlone(["a", "b", "c"], work, opts);
    expect(done).toEqual(["a", "c", "a", "c"]);
    expect(bad).toEqual(["b"]);
    await expect(forEachAlone(["b", "c"], work, { ...opts, alive: async () => { throw new Error("network down"); } })).rejects.toThrow("network down");
    expect(done).toHaveLength(4);
  });
});
