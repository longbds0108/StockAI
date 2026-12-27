import { AppError, logEvent } from "@stockai/shared";
import { z } from "zod";
import { getEnv } from "../env";

/**
 * The only place in the web app that talks to Circle (ADR-009). Circle sends the owner a code by email; the code gives
 * the browser a short-lived user token; with that token the owner confirms one prepared call at a time in Circle's own
 * window. The API key used here can ask for a confirmation, it cannot confirm or sign anything: that takes the user's
 * token and key, or, for the executor, the entity secret, which only the payment worker has.
 *
 * User tokens pass through this process and are never stored or logged.
 */
const BLOCKCHAIN = "ARC-TESTNET";
const ACCOUNT = "EOA";

const ALREADY_INITIALIZED = 155106;
const SESSION_CODES = [155103, 155104, 155105, 155718, 155719];
// address refused, sending failed, or the mail server or the message is not set up in Circle Console
const EMAIL_CODES = [155135, 155138, 155150, 155151, 155154, 155155];
const TOO_MANY_CODES = [155142];
const NO_MONEY_CODES = [155201, 155202, 155204, 155212];
/** states in which Circle will do nothing more with a transaction */
export const CIRCLE_ENDED_BADLY = ["FAILED", "DENIED", "CANCELLED"];

class CircleError extends Error {
  constructor(readonly status: number, readonly code: number | null) {
    super(`Circle answered ${status}${code ? ` (${code})` : ""}`);
  }
}

async function request<T>(schema: z.ZodType<T>, method: "GET" | "POST", path: string, opts: { userToken?: string; body?: Record<string, unknown> } = {}): Promise<T> {
  const env = getEnv();
  let res: Response;
  try {
    res = await fetch(`${env.CIRCLE_API_URL}/v1/w3s${path}`, {
      method,
      headers: { authorization: `Bearer ${env.CIRCLE_API_KEY}`, "content-type": "application/json", ...(opts.userToken ? { "X-User-Token": opts.userToken } : {}) },
      ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new CircleError(0, null);
  }
  const json = (await res.json().catch(() => null)) as { data?: unknown; code?: unknown } | null;
  if (!res.ok) throw new CircleError(res.status, typeof json?.code === "number" ? json.code : null);
  const parsed = schema.safeParse(json?.data);
  if (!parsed.success) throw new CircleError(res.status, null);
  return parsed.data;
}

/** Circle's numbers become errors a person can act on. The log keeps the number, never the request. */
async function asked<T>(what: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof CircleError)) throw e;
    logEvent("warn", "circle.refused", { what, status: e.status, code: e.code });
    const is = (codes: number[]) => e.code !== null && codes.includes(e.code);
    if (is(SESSION_CODES)) throw new AppError("WALLET_SESSION_EXPIRED", "Open the wallet again with a new code");
    if (is(EMAIL_CODES)) throw new AppError("WALLET_EMAIL_FAILED", "Circle could not send the code");
    if (is(TOO_MANY_CODES) || e.status === 429) throw new AppError("RATE_LIMITED", "Too many codes were sent. Try again later");
    if (is(NO_MONEY_CODES)) throw new AppError("WALLET_FEE", "The wallet has too little test USDC for the network fee");
    throw new AppError("UPSTREAM_UNAVAILABLE", "Circle did not accept the request");
  }
}

const id = z.string().min(1).max(200);
const challenge = z.object({ challengeId: id });
const codeTokens = z.object({ deviceToken: z.string().min(1), deviceEncryptionKey: z.string().min(1), otpToken: z.string().min(1) });
const walletRow = z.object({ id, address: z.string().regex(/^0x[0-9a-fA-F]{40}$/), blockchain: z.string(), accountType: z.string().optional(), state: z.string().optional(), createDate: z.string().optional() });
const challengeRow = z.object({ challenge: z.object({ status: z.string(), correlationIds: z.array(z.string()).nullish() }) });
const transactionRow = z.object({ transaction: z.object({ state: z.string(), txHash: z.string().nullish(), refId: z.string().nullish() }) });

/** Circle emails a code. The answer lets this browser, and no other, check the code in Circle's window. */
export const sendCode = (email: string, deviceId: string, key: string) =>
  asked("email.code", () => request(codeTokens, "POST", "/users/email/token", { body: { idempotencyKey: key, deviceId, email } }));

/** The user's plain account on Arc Testnet; the oldest one, so that the answer never changes. */
export const findWallet = (userToken: string) =>
  asked("wallets.list", async () => {
    const { wallets } = await request(z.object({ wallets: z.array(walletRow) }), "GET", `/wallets?blockchain=${BLOCKCHAIN}&pageSize=50`, { userToken });
    const own = wallets.filter((w) => w.blockchain === BLOCKCHAIN && w.accountType === ACCOUNT && (w.state ?? "LIVE") === "LIVE");
    own.sort((a, b) => (a.createDate ?? "").localeCompare(b.createDate ?? "") || a.id.localeCompare(b.id));
    return own[0] ? { id: own[0].id, address: own[0].address.toLowerCase() as `0x${string}` } : null;
  });

/** Asks for a new wallet. It exists only after the owner has confirmed the returned challenge. */
export const requestWallet = (userToken: string, key: string) =>
  asked("wallet.create", async () => {
    const body = { idempotencyKey: key, blockchains: [BLOCKCHAIN], accountType: ACCOUNT };
    try {
      return (await request(challenge, "POST", "/user/initialize", { userToken, body })).challengeId;
    } catch (e) {
      // this email already has a Circle user in this account, only not on Arc Testnet
      if (e instanceof CircleError && e.code === ALREADY_INITIALIZED) return (await request(challenge, "POST", "/user/wallets", { userToken, body })).challengeId;
      throw e;
    }
  });

/** Asks for one call. The key and the reference are the operation's id: repeating the request makes no second one. */
export const requestCall = (userToken: string, input: { walletId: string; to: string; data: string; operationId: string }) =>
  asked("call.request", async () => {
    const body = { idempotencyKey: input.operationId, refId: input.operationId, walletId: input.walletId, contractAddress: input.to, callData: input.data, feeLevel: "MEDIUM" };
    return (await request(challenge, "POST", "/user/transactions/contractExecution", { userToken, body })).challengeId;
  });

export type CallOutcome = { challenge: string; transactionId: string | null; state: string | null; txHash: string | null };
/** What Circle says about a requested call. It only tells where to look: the chain decides what happened. */
export const lookUpCall = (userToken: string, challengeId: string, operationId: string): Promise<CallOutcome> =>
  asked("call.look_up", async () => {
    const { challenge: c } = await request(challengeRow, "GET", `/user/challenges/${encodeURIComponent(challengeId)}`, { userToken });
    for (const transactionId of c.correlationIds ?? []) {
      const { transaction: t } = await request(transactionRow, "GET", `/transactions/${encodeURIComponent(transactionId)}`, { userToken });
      if (t.refId && t.refId !== operationId) continue;
      return { challenge: c.status, transactionId, state: t.state, txHash: /^0x[0-9a-fA-F]{64}$/.test(t.txHash ?? "") ? t.txHash!.toLowerCase() : null };
    }
    return { challenge: c.status, transactionId: null, state: null, txHash: null };
  });
