"use client";

import type { Address, Hex } from "viem";
import type { OperationDto } from "@/lib/server/services/escrow";
import { apiWrite, type ApiError } from "./api";

/**
 * The owner's side of every vault action (ADR-006). The passkey is used here in the browser and nowhere else. Before
 * it signs, the browser builds the calls itself from the readable fields on the screen and compares them with what the
 * server prepared; and it reports every step first, so a request the server canceled can never be sent.
 */
export type OwnerSigner = { storeId: string; clientKey: string; clientUrl: string; address: string; credentialId: string; local: boolean };
export type Prepared = { operation: OperationDto; target: { vault: string | null; factory: string } };
export type SignStep = "passkey" | "send" | "check";

export class WalletError extends Error {
  constructor(readonly key: string, readonly api?: ApiError) {
    super(key);
  }
}

const memory = (address: string) => `stockai.passkey.${address.toLowerCase()}`;
export const rememberPasskey = (address: string, credentialId: string) => {
  try {
    localStorage.setItem(memory(address), credentialId);
  } catch {
    /* private mode: the person picks the passkey by hand next time */
  }
};
const lastPasskey = (address: string) => {
  try {
    return localStorage.getItem(memory(address));
  } catch {
    return null;
  }
};

/** Loaded on demand only: the SDK is large and needs a browser. */
export async function circleClient(clientUrl: string, clientKey: string) {
  const [core, viem, aa, { arcTestnet }] = await Promise.all([import("@circle-fin/modular-wallets-core"), import("viem"), import("viem/account-abstraction"), import("viem/chains")]);
  const transport = core.toModularTransport(`${clientUrl}/arcTestnet`, clientKey);
  return { core, viem, aa, client: viem.createPublicClient({ chain: arcTestnet, transport }), passkeys: core.toPasskeyTransport(clientUrl, clientKey), bundler: aa.createBundlerClient({ chain: arcTestnet, transport }) };
}
type Circle = Awaited<ReturnType<typeof circleClient>>;

/** Asks for the passkey of the store's wallet. `pick` lets the person choose any passkey on the device. */
export async function openWallet(s: Pick<OwnerSigner, "clientUrl" | "clientKey" | "address" | "credentialId">, pick = false) {
  const c = await circleClient(s.clientUrl, s.clientKey);
  const credential = await c.core.toWebAuthnCredential({ transport: c.passkeys, mode: c.core.WebAuthnMode.Login, ...(pick ? {} : { credentialId: lastPasskey(s.address) ?? s.credentialId }) });
  const owner = c.aa.toWebAuthnAccount({ credential, rpId: credential.rpId });
  // the address is always the one StockAI knows: a passkey added during recovery opens the same wallet
  const account = await c.core.toCircleSmartAccount({ client: c.client, owner, address: s.address as Address });
  return { ...c, credential, owner, account };
}
type Account = Awaited<ReturnType<typeof openWallet>>["account"];

async function fees(c: Pick<Circle, "core" | "client">) {
  const price = await c.core.getUserOperationGasPrice(c.client as never).catch(() => null);
  return price?.medium ? { maxFeePerGas: BigInt(price.medium.maxFeePerGas), maxPriorityFeePerGas: BigInt(price.medium.maxPriorityFeePerGas) } : {};
}
/** Fills in nonce, gas and sponsorship; the result is exactly what gets signed and sent. */
async function prepareUserOperation(c: Pick<Circle, "core" | "client" | "bundler" | "aa">, account: Account, calls: { to: Address; data: Hex }[]) {
  const op = await c.bundler.prepareUserOperation({ account, paymaster: true, calls, ...(await fees(c)) } as Parameters<Circle["bundler"]["prepareUserOperation"]>[0]);
  const hash = c.aa.getUserOperationHash({ chainId: c.client.chain.id, entryPointAddress: account.entryPoint.address, entryPointVersion: "0.7", userOperation: { ...op, sender: account.address, signature: "0x" } as never });
  return { op, hash };
}
async function sendSigned(c: Pick<Circle, "bundler">, account: Account, op: unknown, signature: Hex) {
  const { account: _, ...fields } = op as Record<string, unknown>;
  void _;
  return c.bundler.sendUserOperation({ ...fields, sender: account.address, signature, entryPointAddress: account.entryPoint.address } as never);
}

/** Circle's own account functions send by themselves; this waits until the chain has the result. */
async function finished(c: Pick<Circle, "bundler">, hash: Hex) {
  const receipt = await c.bundler.waitForUserOperationReceipt({ hash, timeout: 120_000 });
  if (!receipt.success) throw new WalletError("wallet.circleFailed");
}

/** Adds the key made from the 12 words as a second owner of the wallet. Only its public address leaves this function. */
export async function registerRecovery(s: OwnerSigner, words: string) {
  const { mnemonicToAccount } = await import("viem/accounts");
  const recoveryAddress = mnemonicToAccount(words).address;
  const w = await openWallet(s);
  await finished(w, await w.core.registerRecoveryAddress(w.bundler, { account: w.account, recoveryAddress, paymaster: true, ...(await fees(w)) } as never));
  await call("POST", `/api/v1/stores/${s.storeId}/owner-wallet/recovery`, { recoveryAddress });
}

/** Opens the wallet with the 12 words, gives it a new passkey, and proves that passkey to the server. */
export async function recoverWallet(s: OwnerSigner, words: string, username: string, onStep: (step: "passkey" | "send" | "confirm") => void) {
  const { mnemonicToAccount } = await import("viem/accounts");
  const c = await circleClient(s.clientUrl, s.clientKey);
  onStep("passkey");
  const credential = await c.core.toWebAuthnCredential({ transport: c.passkeys, mode: c.core.WebAuthnMode.Register, username });
  onStep("send");
  const account = await c.core.toCircleSmartAccount({ client: c.client, owner: mnemonicToAccount(words), address: s.address as Address });
  await finished(c, await c.core.executeRecovery(c.bundler, { account, credential, paymaster: true, ...(await fees(c)) } as never));
  onStep("confirm");
  const ch = await call<{ nonce: string; expiresAt: number; challenge: Hex }>("POST", `/api/v1/stores/${s.storeId}/owner-wallet/challenge`, {});
  const signed = await c.aa.toWebAuthnAccount({ credential, rpId: credential.rpId }).sign({ hash: ch.challenge });
  await call("PUT", `/api/v1/stores/${s.storeId}/owner-wallet/recovery`, { credentialId: credential.id, publicKey: credential.publicKey, nonce: ch.nonce, expiresAt: ch.expiresAt, signature: signed.signature, webauthn: signed.webauthn });
  rememberPasskey(s.address, credential.id);
}

const call = async <T>(method: "POST" | "PATCH" | "PUT", url: string, body: unknown): Promise<T> => {
  const r = await apiWrite<T>(method, url, body, { key: crypto.randomUUID() });
  if (!r.ok) throw new WalletError("api", r.error);
  return r.data;
};
export const prepareAction = (storeId: string, request: unknown) => call<Prepared>("POST", `/api/v1/stores/${storeId}/treasury/prepare`, request);
export const stepOperation = (storeId: string, id: string, body: { step: "sign" | "send" | "refused" | "cancel" | "dismiss"; userOpHash?: Hex }) => call<OperationDto>("PATCH", `/api/v1/stores/${storeId}/chain/operations/${id}`, body);
export const checkOperation = (storeId: string, id: string) => call<OperationDto>("POST", `/api/v1/stores/${storeId}/chain/operations/${id}`, {});

export async function signAndSend(s: OwnerSigner, p: Prepared, opts: { pick?: boolean; onStep: (step: SignStep) => void }): Promise<OperationDto> {
  const { buildCalls, sameCalls, OWNER_KINDS } = await import("@stockai/chain");
  const calls = buildCalls(p.target, p.operation.action);
  if (!OWNER_KINDS.includes(p.operation.action.kind) || !sameCalls(calls, p.operation.calls)) throw new WalletError("wallet.callsDiffer");
  opts.onStep("passkey");
  const w = await openWallet(s, opts.pick);
  const { op, hash } = await prepareUserOperation(w, w.account, calls);
  await stepOperation(s.storeId, p.operation.id, { step: "sign", userOpHash: hash });
  const signature = await w.account.signUserOperation(op as never);
  opts.onStep("send");
  await stepOperation(s.storeId, p.operation.id, { step: "send" });
  let sendError: unknown = null;
  try {
    await sendSigned(w, w.account, op, signature);
    rememberPasskey(s.address, w.credential.id);
  } catch (e) {
    // the answer may have been lost on the way back: only the chain can tell, so it is checked either way
    sendError = e;
    console.error("[owner-wallet] send", e);
  }
  opts.onStep("check");
  const last = await waitForResult(s.storeId, p.operation.id, sendError ? 3 : 40);
  if (sendError && last.state === "SUBMITTED") {
    // an answer that says no; a connection that broke says nothing, and that request stays "being checked"
    if (typeof (sendError as { walk?: unknown }).walk === "function" && !/timeout|timed out|fetch|network|HTTP request failed/i.test(String(sendError))) {
      await stepOperation(s.storeId, p.operation.id, { step: "refused" });
    }
    throw sendError;
  }
  return last;
}

/** Asks the server, which asks the chain. Ends early when there is a result. */
export async function waitForResult(storeId: string, id: string, tries: number): Promise<OperationDto> {
  for (let i = 0; ; i++) {
    const op = await checkOperation(storeId, id);
    if (op.state !== "SUBMITTED" || i >= tries) return op;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/** Message key for anything that can go wrong between the button and the chain. */
export function walletErrorKey(e: unknown): string {
  if (e instanceof WalletError) return e.key;
  const name = (e as { name?: string })?.name;
  const text = String((e as { message?: string })?.message ?? "");
  if (name === "NotAllowedError" || /not allowed|cancel/i.test(text)) return "wallet.canceled";
  if (/AA2[34]|signature|unauthori[sz]ed owner/i.test(text)) return "wallet.wrongPasskey";
  if (/entity config/i.test(text)) return "common.circleHasNoPasskeySettingsFor";
  if (name === "SecurityError" || /rp ?id|domain|origin/i.test(text)) return "common.circleDoesNotAllowPasskeysOn";
  return "wallet.circleFailed";
}
