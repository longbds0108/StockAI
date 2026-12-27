import { assertChain, chainClient, DEFAULT_RPC, isLocalRpc, WrongChainError, type ChainClient } from "@stockai/chain";
import { AppError, logEvent, safeErrorMessage } from "@stockai/shared";
import type { Address } from "viem";
import { getEnv } from "../env";

/** The addresses StockAI works with on Arc Testnet. All public; without them the vault features stay off. */
export type ChainConfig = { factory: Address; executor: Address; resolver: Address; rpcUrl: string; local: boolean };

export function chainConfig(): ChainConfig | null {
  const e = getEnv();
  if (!e.ENABLE_ARC_TESTNET || !e.ARC_FACTORY_ADDRESS || !e.ARC_EXECUTOR_ADDRESS || !e.ARC_RESOLVER_ADDRESS) return null;
  const rpcUrl = e.ARC_RPC_URL || DEFAULT_RPC;
  return { factory: e.ARC_FACTORY_ADDRESS as Address, executor: e.ARC_EXECUTOR_ADDRESS as Address, resolver: e.ARC_RESOLVER_ADDRESS as Address, rpcUrl, local: isLocalRpc(rpcUrl) };
}
export function requireChainConfig(): ChainConfig {
  const c = chainConfig();
  if (!c) throw new AppError("CHAIN_NOT_CONFIGURED", "The Arc Testnet contracts are not configured on this server");
  return c;
}

let cached: { url: string; client: ChainClient } | null = null;
let checked: string | null = null;
export function getChainClient(): ChainClient {
  const url = getEnv().ARC_RPC_URL || DEFAULT_RPC;
  if (cached?.url !== url) cached = { url, client: chainClient(url) };
  return cached.client;
}

/** Runs one read of the chain. "No answer" and "wrong chain" become one honest error: unknown, never zero or paid. */
export async function onChain<T>(work: (client: ChainClient) => Promise<T>): Promise<T> {
  const client = getChainClient();
  try {
    const url = getEnv().ARC_RPC_URL || DEFAULT_RPC;
    if (checked !== url) {
      await assertChain(client);
      checked = url;
    }
    return await work(client);
  } catch (e) {
    if (e instanceof AppError) throw e;
    logEvent("warn", e instanceof WrongChainError ? "chain.wrong_chain" : "chain.rpc_failed", { detail: safeErrorMessage(e) });
    throw new AppError("UPSTREAM_UNAVAILABLE", "Arc Testnet RPC did not respond");
  }
}
