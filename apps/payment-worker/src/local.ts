import { arcTestnet, assertChain, chainClient, isLocalRpc } from "@stockai/chain";
import type { Executor } from "@stockai/chain/fund";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { assertFundOrder } from "./circle";

/**
 * Stands in for Circle on a chain on this computer (development and tests). Refuses any other RPC, so it can never
 * send anything to Arc Testnet, and its transactions get no explorer link.
 */
export async function localExecutor(rpcUrl: string, key: Hex): Promise<Executor> {
  if (!isLocalRpc(rpcUrl)) throw new Error("The local executor works only with a chain on this computer");
  const client = chainClient(rpcUrl);
  await assertChain(client);
  const wallet = createWalletClient({ account: privateKeyToAccount(key), chain: arcTestnet, transport: http(rpcUrl) });
  const sent = new Map<string, Hex>();
  return {
    address: wallet.account.address,
    async submit(call, id) {
      assertFundOrder(call);
      if (!sent.has(id)) sent.set(id, await wallet.sendTransaction({ to: call.to, data: call.data, gas: 500_000n }));
      return { providerId: `local:${sent.get(id)}` };
    },
    lookup: async (providerId) => ({ state: "LOCAL", txHash: providerId.slice("local:".length) as Hex, ended: true, error: null }),
  };
}
