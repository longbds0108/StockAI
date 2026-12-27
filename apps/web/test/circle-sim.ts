import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { LocalChain } from "@stockai/chain/testing";
import type { Address, Hex } from "viem";

/**
 * SIMULATION of the part of Circle that the owner's email wallet uses: the server API, and what Circle's window does
 * with a code and a confirmation. Wallets are ordinary accounts on a chain on this computer. Tests only: nothing here
 * reaches Circle or Arc Testnet, and nothing here is evidence of a payment there.
 */
type Wallet = Awaited<ReturnType<LocalChain["wallet"]>>;
type User = { email: string; userToken: string; encryptionKey: string; initialized: boolean; wallet: { id: string; account: Wallet } | null };
type Challenge = { id: string; user: User; status: string; call: { to: Address; data: Hex; refId: string } | null; transactionId: string | null };
export const SIM_KEY = "TEST_API_KEY:simulation:only";
const token = () => randomBytes(24).toString("base64url");

export function circleSimulation(chain: Pick<LocalChain, "wallet" | "client"> | null) {
  const codes = new Map<string, { email: string; code: string; deviceId: string; otpToken: string }>();
  const users = new Map<string, User>();
  const challenges = new Map<string, Challenge>();
  const byKey = new Map<string, string>();
  const transactions = new Map<string, { state: string; txHash: Hex | null; refId: string; user: User }>();
  let mailRefusal: number | null = null;
  const requests: { method: string; path: string; body: Record<string, unknown> }[] = [];

  const userOf = (t: unknown) => [...users.values()].find((u) => u.userToken === t) ?? null;
  const newChallenge = (user: User, key: string, call: Challenge["call"]) => {
    const known = byKey.get(key);
    if (known) return { challengeId: known };
    const id = randomUUID();
    challenges.set(id, { id, user, status: "PENDING", call, transactionId: null });
    byKey.set(key, id);
    return { challengeId: id };
  };

  /** One request of the server API. The numbers are the ones Circle documents. */
  function api(method: string, path: string, headers: { authorization?: string; userToken?: string }, body: Record<string, unknown>): { status: number; json: unknown } {
    requests.push({ method, path, body });
    const no = (status: number, code: number) => ({ status, json: { code, message: "simulated refusal" } });
    const ok = (data: unknown) => ({ status: 200, json: { data } });
    if (headers.authorization !== `Bearer ${SIM_KEY}`) return no(401, 401);
    const [route = ""] = path.split("?");
    if (method === "POST" && route === "/users/email/token") {
      if (!body.deviceId) return no(400, 155137);
      if (mailRefusal) return no(mailRefusal === 155150 ? 404 : 400, mailRefusal);
      const c = { email: String(body.email), code: String(randomInt(0, 1_000_000)).padStart(6, "0"), deviceId: String(body.deviceId), otpToken: token() };
      const deviceToken = token();
      codes.set(deviceToken, c);
      return ok({ deviceToken, deviceEncryptionKey: token(), otpToken: c.otpToken });
    }
    const user = userOf(headers.userToken);
    if (!user) return no(403, 155105);
    if (method === "GET" && route === "/wallets") {
      return ok({ wallets: user.wallet ? [{ id: user.wallet.id, address: user.wallet.account.account.address, blockchain: "ARC-TESTNET", accountType: "EOA", state: "LIVE", createDate: "2026-01-01T00:00:00Z" }] : [] });
    }
    if (method === "POST" && route === "/user/initialize") return user.initialized ? no(409, 155106) : ok(newChallenge(user, String(body.idempotencyKey), null));
    if (method === "POST" && route === "/user/wallets") return ok(newChallenge(user, String(body.idempotencyKey), null));
    if (method === "POST" && route === "/user/transactions/contractExecution") {
      if (!user.wallet || body.walletId !== user.wallet.id) return no(404, 156001);
      return ok(newChallenge(user, String(body.idempotencyKey), { to: body.contractAddress as Address, data: body.callData as Hex, refId: String(body.refId) }));
    }
    const c = challenges.get(route.replace("/user/challenges/", ""));
    if (method === "GET" && route.startsWith("/user/challenges/")) return c?.user === user ? ok({ challenge: { id: c.id, status: c.status, correlationIds: c.transactionId ? [c.transactionId] : [] } }) : no(404, 155116);
    const t = transactions.get(route.replace("/transactions/", ""));
    if (method === "GET" && route.startsWith("/transactions/")) return t?.user === user ? ok({ transaction: { state: t.state, txHash: t.txHash, refId: t.refId } }) : no(404, 156003);
    return no(404, 404);
  }

  return {
    api, requests,
    /** what stands in the last email: to this address, or to anybody */
    lastCode: (email?: string) => [...codes.values()].findLast((c) => !email || c.email === email)?.code ?? null,
    /** the window that takes the code */
    /** the next codes cannot be sent: Circle answers with this number until it is null again */
    refuseMail(code: number | null) {
      mailRefusal = code;
    },
    verify(deviceToken: string, otpToken: string, code: string) {
      const c = codes.get(deviceToken);
      if (!c || c.otpToken !== otpToken || c.code !== code) return null;
      codes.delete(deviceToken);
      const user = users.get(c.email) ?? { email: c.email, userToken: "", encryptionKey: "", initialized: false, wallet: null };
      Object.assign(user, { userToken: token(), encryptionKey: token() });
      users.set(c.email, user);
      return { userToken: user.userToken, encryptionKey: user.encryptionKey, refreshToken: token() };
    },
    /** the window that asks for a yes; the wallet then really sends the call, on the local chain */
    async confirm(challengeId: string, auth: { userToken?: string; encryptionKey?: string }): Promise<boolean> {
      const c = challenges.get(challengeId);
      if (!c || !chain || c.status !== "PENDING" || c.user.userToken !== auth.userToken || c.user.encryptionKey !== auth.encryptionKey) return false;
      c.status = "COMPLETE";
      if (!c.call) {
        c.user.initialized = true;
        c.user.wallet ??= { id: randomUUID(), account: await chain.wallet() };
        return true;
      }
      const id = randomUUID();
      // gas is given, so that a call the contract refuses still reaches the chain and fails there
      const txHash = await c.user.wallet!.account.sendTransaction({ to: c.call.to, data: c.call.data, gas: 5_000_000n });
      await chain.client.waitForTransactionReceipt({ hash: txHash });
      transactions.set(id, { state: "COMPLETE", txHash, refId: c.call.refId, user: c.user });
      c.transactionId = id;
      return true;
    },
    /** Circle takes the confirmation and then gives up before anything is sent */
    failBeforeSending(challengeId: string) {
      const c = challenges.get(challengeId)!;
      const id = randomUUID();
      transactions.set(id, { state: "FAILED", txHash: null, refId: c.call!.refId, user: c.user });
      Object.assign(c, { status: "COMPLETE", transactionId: id });
    },
    endSession(userToken: string) {
      const u = userOf(userToken);
      if (u) u.userToken = token();
    },
  };
}
export type CircleSimulation = ReturnType<typeof circleSimulation>;

export async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const c of req) raw += c;
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}
/** Answers a request to Circle's server API, or returns false for any other address. */
export async function answerApi(sim: CircleSimulation, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (!req.url?.startsWith("/v1/w3s/")) return false;
  const h = req.headers;
  const r = sim.api(req.method ?? "GET", req.url.slice("/v1/w3s".length), { authorization: h.authorization, userToken: h["x-user-token"] as string | undefined }, await readBody(req));
  res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.json));
  return true;
}
export async function serveCircle(sim: CircleSimulation) {
  const server = createServer((req, res) => void answerApi(sim, req, res).then((done) => done || res.writeHead(404).end()));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, stop: () => server.close() };
}
