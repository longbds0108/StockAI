import { getAddress, parseEventLogs, type Address, type Hex } from "viem";
import { factoryAbi, vaultAbi } from "./abi";
import { checkVault, readOrder, readUsdc, readVaultState, type ChainClient } from "./client";
import { explorerAddress, explorerTx } from "./constants";

const plain = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x))) as Record<string, unknown>;
/** blocks per eth_getLogs request */
const STEP = 9_000n;

/** What a vault did, read from the chain at one block: its parties, its state, every order and every event with its transaction. */
export async function collectProof(client: ChainClient, factory: Address, vault: Address, fromBlock: bigint) {
  const rpc = client.transport.url as string;
  const read = (functionName: "owner" | "executor" | "resolver") => client.readContract({ address: vault, abi: vaultAbi, functionName });
  const [owner, executor, resolver, head] = await Promise.all([read("owner"), read("executor"), read("resolver"), client.getBlockNumber()]);
  const problems = await checkVault(client, factory, vault, { owner, executor, resolver });
  if (problems.length > 0) throw new Error(`Not a vault of this factory: ${problems.join(", ")}`);
  const events: { event: string; order: string | null; args: Record<string, unknown>; transaction: string; block: number; time: string; explorer: string | null }[] = [];
  const times = new Map<bigint, string>();
  for (let from = fromBlock; from <= head; from += STEP) {
    const to = from + STEP - 1n < head ? from + STEP - 1n : head;
    for (const l of parseEventLogs({ abi: [...vaultAbi, ...factoryAbi], logs: await client.getLogs({ address: [vault, factory], fromBlock: from, toBlock: to }) })) {
      const args = plain(l.args);
      if (getAddress(l.address) === getAddress(factory) && getAddress(String(args.vault)) !== getAddress(vault)) continue;
      if (!times.has(l.blockNumber)) times.set(l.blockNumber, new Date(Number((await client.getBlock({ blockNumber: l.blockNumber })).timestamp) * 1000).toISOString());
      events.push({ event: l.eventName, order: (args.id as string | undefined) ?? null, args, transaction: l.transactionHash, block: Number(l.blockNumber), time: times.get(l.blockNumber)!, explorer: explorerTx(l.transactionHash, rpc) });
    }
  }
  const ids = [...new Set(events.map((e) => e.order).filter((o): o is string => o !== null))];
  return {
    readAtBlock: Number(head),
    vault: { address: vault, owner, executor, resolver, usdcBalance: (await readUsdc(client, vault, head)).toString(), state: plain(await readVaultState(client, vault, head)), explorer: explorerAddress(vault, rpc) },
    orders: await Promise.all(ids.map(async (id) => ({ id, ...plain(await readOrder(client, vault, id as Hex, head)) }))),
    events,
  };
}
