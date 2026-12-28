import { createPublicClient, decodeErrorResult, erc20Abi, getAddress, http, type Address, type Hex, type PublicClient, type Transport } from "viem";
import { factoryAbi, vaultAbi } from "./abi";
import { arcTestnet, CHAIN_ID, USDC } from "./constants";
import { ESCROW_STATES, type EscrowState } from "./states";

export type ChainClient = PublicClient<Transport, typeof arcTestnet>;
export class WrongChainError extends Error {}

/** Read-only client. `assertChain` must pass before anything it returns is believed. */
export const chainClient = (rpcUrl: string, opts: { timeoutMs?: number; pollingMs?: number; retries?: number } = {}): ChainClient =>
  createPublicClient({ chain: arcTestnet, transport: http(rpcUrl, { timeout: opts.timeoutMs ?? 12_000, retryCount: opts.retries ?? 2 }), pollingInterval: opts.pollingMs, cacheTime: 0, batch: { multicall: false } }) as ChainClient;

export async function assertChain(client: ChainClient) {
  const id = await client.getChainId();
  if (id !== CHAIN_ID) throw new WrongChainError(`RPC answers for chain ${id}, not Arc Testnet (${CHAIN_ID})`);
}

export type VaultState = {
  free: string; locked: string; spentToday: string; spentPeriod: string; day: number; period: number; balance: string;
  maxOrder: string; maxDaily: string; maxPeriod: string; maxLocked: string; policyVersion: string; frozen: boolean; executor: string;
};

export async function readVaultState(client: ChainClient, vault: Address, blockNumber?: bigint): Promise<VaultState> {
  const at = { address: vault, abi: vaultAbi, blockNumber } as const;
  const [t, p] = await Promise.all([client.readContract({ ...at, functionName: "getTreasury" }), client.readContract({ ...at, functionName: "getPolicy" })]);
  const [limits, version, frozen, executor] = p;
  return {
    free: t.free.toString(), locked: t.locked.toString(), spentToday: t.spentToday.toString(), spentPeriod: t.spentPeriod.toString(), day: Number(t.day), period: Number(t.period), balance: t.balance.toString(),
    maxOrder: limits.maxOrder.toString(), maxDaily: limits.maxDaily.toString(), maxPeriod: limits.maxPeriod.toString(), maxLocked: limits.maxLocked.toString(),
    policyVersion: version.toString(), frozen, executor: executor.toLowerCase(),
  };
}

export type ChainOrder = { state: EscrowState; supplier: string; amount: bigint; released: bigint; refunded: bigint; disputedAt: number; authExpiry: number; confirmDeadline: number; shipDeadline: number; inspectionDeadline: number; termsHash: Hex };
export async function readOrder(client: ChainClient, vault: Address, id: Hex, blockNumber?: bigint): Promise<ChainOrder> {
  const o = await client.readContract({ address: vault, abi: vaultAbi, functionName: "getOrder", args: [id], blockNumber });
  return {
    state: ESCROW_STATES[o.state]!, supplier: o.supplier.toLowerCase(), amount: o.amount, released: o.released, refunded: o.refunded, disputedAt: Number(o.disputedAt),
    authExpiry: Number(o.authExpiry), confirmDeadline: Number(o.confirmDeadline), shipDeadline: Number(o.shipDeadline), inspectionDeadline: Number(o.inspectionDeadline), termsHash: o.termsHash,
  };
}
export async function readProposal(client: ChainClient, vault: Address, id: Hex) {
  const p = await client.readContract({ address: vault, abi: vaultAbi, functionName: "getProposal", args: [id] });
  return p.kind === 0 ? null : { by: p.proposer.toLowerCase(), kind: p.kind === 1 ? ("CANCEL" as const) : ("SETTLEMENT" as const), nonce: p.nonce.toString(), expiry: Number(p.expiry), supplierAmount: p.supplierAmount.toString() };
}

/** Name of the contract error a 4-byte selector stands for. */
export function errorName(selector: Hex): string | null {
  try {
    return decodeErrorResult({ abi: vaultAbi, data: selector }).errorName;
  } catch {
    return null;
  }
}
/** Could the executor fund this order now? `reason` is the contract's own error name. */
export async function readCanFund(client: ChainClient, vault: Address, id: Hex): Promise<{ ok: boolean; reason: string | null }> {
  const [ok, selector] = await client.readContract({ address: vault, abi: vaultAbi, functionName: "canFund", args: [id] });
  return { ok, reason: ok ? null : (errorName(selector) ?? "Unknown") };
}

export type Ceilings = { maxOrder: bigint; maxDaily: bigint; maxPeriod: bigint; maxLocked: bigint };
/** What no limit of this vault can go above. Fixed when the vault was made, so one reading is enough for ever. */
export async function readCeilings(client: ChainClient, vault: Address): Promise<Ceilings> {
  const at = { address: vault, abi: vaultAbi } as const;
  const [maxOrder, maxDaily, maxPeriod, maxLocked] = await Promise.all([
    client.readContract({ ...at, functionName: "ceilingOrder" }),
    client.readContract({ ...at, functionName: "ceilingDaily" }),
    client.readContract({ ...at, functionName: "ceilingPeriod" }),
    client.readContract({ ...at, functionName: "ceilingLocked" }),
  ]);
  return { maxOrder, maxDaily, maxPeriod, maxLocked };
}

/** Test USDC of an address, ERC-20 view with 6 decimals. */
export const readUsdc = (client: ChainClient, who: Address, blockNumber?: bigint) => client.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [who], blockNumber });

/** A vault counts only when the known factory made it, for USDC, and its parties are the expected ones. */
export async function checkVault(client: ChainClient, factory: Address, vault: Address, expected: { owner: string; executor?: string; resolver: string }): Promise<string[]> {
  const v = { address: vault, abi: vaultAbi } as const;
  const [known, token, owner, resolver, executor] = await Promise.all([
    client.readContract({ address: factory, abi: factoryAbi, functionName: "isVault", args: [vault] }),
    client.readContract({ ...v, functionName: "token" }),
    client.readContract({ ...v, functionName: "owner" }),
    client.readContract({ ...v, functionName: "resolver" }),
    client.readContract({ ...v, functionName: "executor" }),
  ]);
  const same = (a: string, b: string) => getAddress(a) === getAddress(b);
  return [
    !known && "NOT_FROM_FACTORY",
    !same(token, USDC) && "WRONG_TOKEN",
    !same(owner, expected.owner) && "WRONG_OWNER",
    !same(resolver, expected.resolver) && "WRONG_RESOLVER",
    expected.executor !== undefined && !same(executor, expected.executor) && "WRONG_EXECUTOR",
  ].filter((x): x is string => Boolean(x));
}
