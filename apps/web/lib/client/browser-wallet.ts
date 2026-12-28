"use client";

import type { Address, Hex } from "viem";
import type { VaultAction } from "@stockai/chain";

/**
 * The ordinary browser wallet of a supplier or of the resolver (EIP-1193, found through EIP-6963). StockAI only asks
 * it for the few calls of the closed list in @stockai/chain, and never for a token approval or a transfer.
 */
type Provider = { request: (a: { method: string; params?: unknown }) => Promise<unknown> };
export type BrowserWallet = { id: string; name: string; provider: Provider };

export class BrowserWalletError extends Error {
  constructor(readonly key: string, readonly params?: Record<string, string>) {
    super(key);
  }
}

export async function findWallets(): Promise<BrowserWallet[]> {
  const found = new Map<string, BrowserWallet>();
  const on = (e: Event) => {
    const d = (e as CustomEvent<{ info: { uuid: string; name: string }; provider: Provider }>).detail;
    if (d?.provider) found.set(d.info.uuid, { id: d.info.uuid, name: d.info.name.slice(0, 40), provider: d.provider });
  };
  window.addEventListener("eip6963:announceProvider", on);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((r) => setTimeout(r, 300));
  window.removeEventListener("eip6963:announceProvider", on);
  const old = (window as { ethereum?: Provider }).ethereum;
  if (found.size === 0 && old) found.set("injected", { id: "injected", name: "Wallet", provider: old });
  return [...found.values()];
}

const code = (e: unknown) => (e as { code?: number })?.code;
async function ask<T>(p: Provider, method: string, params?: unknown): Promise<T> {
  try {
    return (await p.request({ method, ...(params ? { params } : {}) })) as T;
  } catch (e) {
    if (code(e) === 4001) throw new BrowserWalletError("bw.canceled");
    throw e;
  }
}

/** `choose`: the person wants another account than the one the wallet gave before, so the wallet shows its list again. */
export async function connect(w: BrowserWallet, choose = false): Promise<Address> {
  const { getAddress } = await import("viem");
  if (choose) {
    await ask(w.provider, "wallet_requestPermissions", [{ eth_accounts: {} }]).catch((e) => {
      if (e instanceof BrowserWalletError) throw e; // canceled; a wallet without this call just answers below
    });
  }
  const [a] = await ask<string[]>(w.provider, "eth_requestAccounts");
  if (!a) throw new BrowserWalletError("bw.canceled");
  return getAddress(a);
}

export async function signMessage(w: BrowserWallet, address: Address, message: string): Promise<Hex> {
  const { stringToHex } = await import("viem");
  return ask<Hex>(w.provider, "personal_sign", [stringToHex(message), address]);
}

async function toArc(p: Provider, rpcUrl: string) {
  const { arcTestnet, CHAIN_ID } = await import("@stockai/chain/constants");
  const chainId = `0x${CHAIN_ID.toString(16)}`;
  const now = async () => Number(await ask<string>(p, "eth_chainId"));
  if ((await now()) === CHAIN_ID) return;
  try {
    await ask(p, "wallet_switchEthereumChain", [{ chainId }]);
  } catch (e) {
    if (e instanceof BrowserWalletError) throw e;
    await ask(p, "wallet_addEthereumChain", [{ chainId, chainName: arcTestnet.name, nativeCurrency: arcTestnet.nativeCurrency, rpcUrls: [rpcUrl], blockExplorerUrls: [arcTestnet.blockExplorers.default.url] }]).catch(() => {});
  }
  if ((await now()) !== CHAIN_ID) throw new BrowserWalletError("bw.wrongNetwork");
}

/** Sends one action from the expected address and waits until the chain has it. */
export async function sendAction(w: BrowserWallet, opts: { from: string; vault: string; factory: string; rpcUrl: string; action: VaultAction }) {
  const { buildCalls } = await import("@stockai/chain");
  const [call] = buildCalls(opts, opts.action);
  const account = await connect(w);
  if (account.toLowerCase() !== opts.from.toLowerCase()) throw new BrowserWalletError("bw.wrongAccount", { address: `${opts.from.slice(0, 8)}…${opts.from.slice(-6)}` });
  await toArc(w.provider, opts.rpcUrl);
  const hash = await ask<Hex>(w.provider, "eth_sendTransaction", [{ from: account, to: call!.to, data: call!.data }]);
  for (let i = 0; i < 60; i++) {
    const receipt = await ask<{ status: string } | null>(w.provider, "eth_getTransactionReceipt", [hash]).catch(() => null);
    if (receipt) {
      if (Number(receipt.status) !== 1) throw new BrowserWalletError("bw.failed");
      return hash;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return hash;
}

export const browserWalletKey = (e: unknown): [key: string, params?: Record<string, string>] => (e instanceof BrowserWalletError ? [e.key, e.params] : ["bw.failed"]);
