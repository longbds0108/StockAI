"use client";

import type { W3SSdk } from "@circle-fin/w3s-pw-web-sdk";
import type { OperationDto } from "@/lib/server/services/escrow";
import type { CheckedOperation } from "@/lib/server/services/treasury";
import type { ConnectResult } from "@/lib/server/services/owner-wallet";
import { apiWrite, type ApiError } from "./api";

/**
 * The owner's side of every vault action (ADR-009). Circle emails a code, the owner types it into Circle's window, and
 * this page may then ask for confirmations until it is closed. Before each one the browser builds the call itself from
 * the readable fields on the screen and compares it with what the server prepared; and it reports every step first, so
 * a request the server canceled can never be confirmed.
 */
export type WalletAccess = { storeId: string; userId: string; appId: string };
export type OwnerSigner = WalletAccess & { address: string; local: boolean };
export type Prepared = { operation: OperationDto; target: { vault: string | null; factory: string }; /** a second call follows once this one is confirmed */ more: boolean };
export type SignStep = "code" | "confirm" | "check";

export class WalletError extends Error {
  constructor(readonly key: string, readonly api?: ApiError) {
    super(key);
  }
}

type Session = { owner: string; userToken: string; encryptionKey: string; address: string | null };
/** In memory only: closing or reloading the page forgets it, and the next action asks for a new code. */
let session: Session | null = null;
const ownerOf = (a: WalletAccess) => `${a.appId}:${a.userId}`;

const call = async <T>(method: "POST" | "PATCH", url: string, body: unknown, walletToken?: string): Promise<T> => {
  const r = await apiWrite<T>(method, url, body, { key: crypto.randomUUID(), walletToken });
  if (r.ok) return r.data;
  if (r.error.code === "WALLET_SESSION_EXPIRED") session = null;
  throw new WalletError("api", r.error);
};
const tokenFor = () => session?.userToken;
export const prepareAction = (storeId: string, request: unknown) => call<Prepared>("POST", `/api/v1/stores/${storeId}/treasury/prepare`, request);
export const stepOperation = (storeId: string, id: string, body: { step: "sign" | "send" | "refused" | "cancel" | "dismiss" }) =>
  call<OperationDto & { challengeId?: string }>("PATCH", `/api/v1/stores/${storeId}/chain/operations/${id}`, body, tokenFor());
export const checkOperation = (storeId: string, id: string) => call<CheckedOperation>("POST", `/api/v1/stores/${storeId}/chain/operations/${id}`, {}, tokenFor());

/* ---------------- Circle's window ---------------- */

let sdk: W3SSdk | null = null;
/** Loaded on demand only: the SDK is large and needs a browser. */
async function circle(appId: string): Promise<W3SSdk> {
  if (!sdk) {
    const { W3SSdk: Sdk } = await import("@circle-fin/w3s-pw-web-sdk");
    sdk = new Sdk({ appSettings: { appId } });
  }
  return sdk;
}
const frame = () => document.getElementById("sdkIframe");

/**
 * Waits for an answer of Circle's window. The SDK says nothing when a person simply closes it, so its frame is watched
 * as well; and a window that never loads must not leave the page waiting for ever.
 */
function fromWindow<T>(open: (done: (v: T) => void, failed: (e: unknown) => void) => void, loadMs = 20_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let seen = false;
    let gone = 0;
    const end = (work: () => void) => {
      clearInterval(watch);
      frame()?.remove();
      work();
    };
    const watch = setInterval(() => {
      if (frame()) seen = true;
      gone = !seen || frame() ? 0 : gone + 1;
      // a moment of patience: the frame goes away just before a good answer arrives
      if (gone >= 5) end(() => reject(new WalletError("wallet.canceled")));
    }, 300);
    const load = setTimeout(() => end(() => reject(new WalletError("wallet.circleFailed"))), loadMs);
    const loaded = (e: MessageEvent) => {
      if (e.origin !== "https://pw-auth.circle.com") return;
      // it was there, even if it is closed again before the watch looks for the first time
      seen = true;
      clearTimeout(load);
      window.removeEventListener("message", loaded);
    };
    window.addEventListener("message", loaded);
    open((v) => end(() => resolve(v)), (e) => end(() => reject(e)));
  });
}

/** codes after which the open window cannot succeed any more; for the others the person can try again inside it */
const CODE_IS_DEAD = [155130, 155131, 155132, 155141, 155142, 155143, 155144, 155145];
const USER_CANCELED = 155701;
function circleError(e: { code?: number } | undefined): WalletError {
  if (e?.code === USER_CANCELED) return new WalletError("wallet.canceled");
  if (e?.code !== undefined && CODE_IS_DEAD.includes(e.code)) return new WalletError("wallet.codeDead");
  return new WalletError("wallet.circleFailed");
}

type CodeTokens = { email: string; deviceToken: string; deviceEncryptionKey: string; otpToken: string };
async function askForCode(a: WalletAccess): Promise<{ userToken: string; encryptionKey: string }> {
  const s = await circle(a.appId);
  const deviceId = await s.getDeviceId().catch(() => {
    throw new WalletError("wallet.circleFailed");
  });
  return fromWindow((done, failed) => {
    const send = async () => {
      const { email, deviceToken, deviceEncryptionKey, otpToken } = await call<CodeTokens>("POST", `/api/v1/stores/${a.storeId}/owner-wallet/code`, { deviceId });
      s.updateConfigs({ appSettings: { appId: a.appId }, loginConfigs: { deviceToken, deviceEncryptionKey, otpToken, email: { email } } as never }, (error, result) => {
        if (result && !error) done({ userToken: result.userToken, encryptionKey: result.encryptionKey });
        else if (error?.code !== undefined && CODE_IS_DEAD.includes(error.code)) failed(circleError(error));
      });
      s.verifyOtp();
    };
    s.setOnResendOtpEmail(() => void send().catch(failed));
    void send().catch(failed);
  }, 45_000);
}

/** The owner's yes or no to one thing Circle has prepared. A "yes" is no proof of a result. */
async function confirmChallenge(a: WalletAccess, at: Session, challengeId: string): Promise<void> {
  const s = await circle(a.appId);
  s.updateConfigs({ appSettings: { appId: a.appId }, authentication: { userToken: at.userToken, encryptionKey: at.encryptionKey } });
  await fromWindow<void>((done, failed) => s.execute(challengeId, (error) => (error ? failed(circleError(error)) : done())));
}

/** Opens the owner's wallet with a code from the email, and creates it the first time. Asks nothing if it is open. */
export async function openWallet(a: WalletAccess, onStep: (step: "code" | "create") => void): Promise<string> {
  if (session?.owner !== ownerOf(a)) session = null;
  if (session?.address) return session.address;
  onStep("code");
  const now: Session = { owner: ownerOf(a), address: null, ...(await askForCode(a)) };
  const connect = (waiting: boolean) => call<ConnectResult>("POST", `/api/v1/stores/${a.storeId}/owner-wallet/connect`, { waiting }, now.userToken);
  let r = await connect(false);
  if (r.status === "CONFIRM") {
    onStep("create");
    await confirmChallenge(a, now, r.challengeId);
    for (let i = 0; i < 20; i++) {
      r = await connect(true);
      if (r.status === "READY") break;
      await new Promise((x) => setTimeout(x, 1_500));
    }
  }
  if (r.status !== "READY") throw new WalletError("wallet.stillCreating");
  session = { ...now, address: r.wallet.address };
  return r.wallet.address;
}

/* ---------------- one action ---------------- */

export async function signAndSend(s: OwnerSigner, p: Prepared, onStep: (step: SignStep) => void): Promise<CheckedOperation> {
  const { buildCalls, sameCalls, OWNER_KINDS } = await import("@stockai/chain");
  const calls = buildCalls(p.target, p.operation.action);
  if (!OWNER_KINDS.includes(p.operation.action.kind) || !sameCalls(calls, p.operation.calls)) throw new WalletError("wallet.callsDiffer");
  if ((await openWallet(s, () => onStep("code"))) !== s.address.toLowerCase()) throw new WalletError("wallet.otherWallet");
  onStep("confirm");
  const { challengeId } = await stepOperation(s.storeId, p.operation.id, { step: "sign" });
  if (!challengeId || !session) throw new WalletError("wallet.circleFailed");
  // a confirmed call leaves at once, so "sending" is reported before Circle's window opens
  await stepOperation(s.storeId, p.operation.id, { step: "send" });
  let noAnswer: unknown = null;
  try {
    await confirmChallenge(s, session, challengeId);
  } catch (e) {
    noAnswer = e;
  }
  onStep("check");
  if (noAnswer) {
    // the window ended without a yes. The server asks Circle whether something was confirmed after all
    const op = await stepOperation(s.storeId, p.operation.id, { step: "refused" });
    if (op.state !== "SUBMITTED") throw noAnswer;
  }
  // the second call is prepared from the vault's new figures, so it waits for them too
  return waitForResult(s.storeId, p.operation.id, 40, p.more);
}

/** Asks the server, which asks the chain. Ends early when there is a result; `withFigures` waits for the vault's new figures as well. */
export async function waitForResult(storeId: string, id: string, tries: number, withFigures = false): Promise<CheckedOperation> {
  for (let i = 0; ; i++) {
    const op = await checkOperation(storeId, id);
    if ((op.state !== "SUBMITTED" && !(withFigures && op.vaultBehind)) || i >= tries) return op;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/** Message key for anything that can go wrong between the button and the chain. */
export const walletErrorKey = (e: unknown): string => (e instanceof WalletError && !e.api ? e.key : "wallet.circleFailed");
