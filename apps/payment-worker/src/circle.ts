import { initiateDeveloperControlledWalletsClient } from "@circle-fin/developer-controlled-wallets";
import type { Call } from "@stockai/chain";
import { vaultAbi } from "@stockai/chain";
import { ExecutorRefused, type Executor } from "@stockai/chain/fund";
import { decodeFunctionData, getAddress, type Hex } from "viem";

/**
 * The only place that talks to Circle's developer-controlled wallets. It accepts one kind of call: fundOrder(id).
 * Whatever else a bug might pass in is refused here, before Circle hears of it. The key and the entity secret live
 * in this process only. The SDK encrypts the secret anew for every request.
 */
type Client = ReturnType<typeof initiateDeveloperControlledWalletsClient>;
const BLOCKCHAIN = "ARC-TESTNET";
const ENDED = ["COMPLETE", "FAILED", "DENIED", "CANCELLED"];

export function assertFundOrder(call: Call) {
  const { functionName } = decodeFunctionData({ abi: vaultAbi, data: call.data });
  if (functionName !== "fundOrder") throw new ExecutorRefused(`not allowed: ${functionName}`);
}

/** Circle's answer said no (a 4xx other than "too many requests"); anything else may have been accepted. */
function refusal(e: unknown): string | null {
  const x = e as { status?: number; code?: number; response?: { status?: number }; message?: string };
  const status = x.response?.status ?? x.status;
  if (!status || status < 400 || status >= 500 || status === 408 || status === 429) return null;
  return status === 401 || status === 403 ? null : `CIRCLE_${status}${x.code ? `_${x.code}` : ""}`;
}

export async function circleExecutor(cfg: { apiKey: string; entitySecret: string; walletId: string; expectedAddress: string; baseUrl?: string }): Promise<Executor> {
  const client: Client = initiateDeveloperControlledWalletsClient({ apiKey: cfg.apiKey, entitySecret: cfg.entitySecret, ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}) });
  const wallet = (await client.getWallet({ id: cfg.walletId })).data?.wallet;
  if (!wallet) throw new Error("Circle does not know this executor wallet");
  if (wallet.blockchain !== BLOCKCHAIN) throw new Error(`The executor wallet is on ${wallet.blockchain}, not ${BLOCKCHAIN}`);
  // the server's checks read who sent the transaction; a smart wallet would send it through a bundler
  if (wallet.accountType !== "EOA") throw new Error("The executor wallet must be an EOA");
  if (getAddress(wallet.address) !== getAddress(cfg.expectedAddress)) throw new Error("ARC_EXECUTOR_ADDRESS is not the address of this Circle wallet");
  return {
    address: getAddress(wallet.address),
    async submit(call, key) {
      assertFundOrder(call);
      try {
        const res = await client.createContractExecutionTransaction({ walletId: cfg.walletId, contractAddress: call.to, callData: call.data, idempotencyKey: key, refId: key, fee: { type: "level", config: { feeLevel: "MEDIUM" } } });
        if (!res.data?.id) throw new Error("Circle returned no transaction id");
        return { providerId: res.data.id };
      } catch (e) {
        const no = refusal(e);
        if (no) throw new ExecutorRefused(no);
        // the SDK's error carries the request with its headers: keep only the message
        throw new Error(`Circle did not answer: ${String((e as Error).message).slice(0, 120)}`);
      }
    },
    async lookup(providerId) {
      const t = await client.getTransaction({ id: providerId }).then((r) => r.data?.transaction, (e) => {
        throw new Error(`Circle did not answer: ${String((e as Error).message).slice(0, 120)}`);
      });
      if (!t) throw new Error("Circle returned no transaction");
      return { state: t.state, txHash: (t.txHash as Hex | undefined) || null, ended: ENDED.includes(t.state), error: t.errorReason ?? null };
    },
  };
}
