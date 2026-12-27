import { erc20Abi, getAbiItem, parseEventLogs, type Address, type Hex, type Log, TransactionReceiptNotFoundError } from "viem";
import { factoryAbi, vaultAbi } from "./abi";
import { buildCalls, expectedEvents, type VaultAction } from "./calls";
import { assertChain, readOrder, type ChainClient } from "./client";
import { USDC } from "./constants";
import type { EscrowState } from "./states";

const approvalEvent = getAbiItem({ abi: erc20Abi, name: "Approval" });

export type VerifyInput = {
  action: VaultAction;
  /** the plain account that has to be the sender: the owner's wallet or the executor */
  signer: Address;
  vault: Address | null;
  factory: Address;
  txHash: Hex | null;
};
export type VerifyResult =
  | { status: "PENDING"; reason: string }
  | { status: "FAILED"; reason: string; txHash: Hex; blockNumber: bigint }
  | { status: "NEEDS_REVIEW"; reason: string; txHash: Hex; blockNumber: bigint }
  | { status: "CONFIRMED"; txHash: Hex; blockNumber: bigint; gasCostNative: bigint; vault: Address | null };

/** what the order must look like right after the action; later states are fine too, the chain may have moved on */
const AFTER: Partial<Record<VaultAction["kind"], EscrowState[]>> = {
  AUTHORIZE_ORDER: ["Authorized"], REVOKE_ORDER: ["Revoked"], FUND_ORDER: ["Funded"], ACCEPT_RECEIPT: ["Settled"], OPEN_DISPUTE: ["Disputed"], ESCALATE_OVERDUE: ["Disputed"],
  REFUND_EXPIRED: ["Refunded"], ACCEPT_CANCEL: ["Refunded"], CONFIRM_ORDER: ["Confirmed"], REJECT_ORDER: ["Refunded"], MARK_SHIPPED: ["Shipped"],
};

/** states an order can still reach from a given one, per the contract */
const CLOSED: EscrowState[] = ["Settled", "Refunded", "PartiallySettled"];
const REACHABLE: Record<EscrowState, EscrowState[]> = {
  None: [], Authorized: ["Funded", "Confirmed", "Shipped", "Disputed", "Revoked", ...CLOSED], Funded: ["Confirmed", "Shipped", "Disputed", ...CLOSED], Confirmed: ["Shipped", "Disputed", ...CLOSED],
  Shipped: ["Disputed", ...CLOSED], Disputed: CLOSED, Settled: [], Refunded: [], PartiallySettled: [], Revoked: [],
};

const lower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : typeof v === "bigint" ? v.toString() : v);

type EventRow = { eventName: string; logIndex: number; transactionHash: Hex; args: Record<string, unknown> };
/** The logs of one contract StockAI knows, decoded. Anything from another address is left out. */
function eventsOf(from: "VAULT" | "FACTORY" | "USDC", input: Pick<VerifyInput, "vault" | "factory">, logs: Log[]): EventRow[] {
  const address = from === "VAULT" ? input.vault : from === "FACTORY" ? input.factory : USDC;
  const own = logs.filter((l) => address !== null && l.address.toLowerCase() === address.toLowerCase());
  return parseEventLogs({ abi: from === "VAULT" ? vaultAbi : from === "FACTORY" ? factoryAbi : erc20Abi, logs: own, strict: true }) as unknown as EventRow[];
}
const matches = (l: EventRow, want: { event: string; args: Record<string, unknown> }) => l.eventName === want.event && Object.entries(want.args).every(([k, v]) => lower(l.args[k]) === lower(v));

/** The transaction must be the very call that was asked for, sent by the expected wallet, without native value. */
async function isAskedCall(client: ChainClient, input: Omit<VerifyInput, "txHash">, txHash: Hex): Promise<"WRONG_SIGNER" | "WRONG_CALL" | null> {
  const tx = await client.getTransaction({ hash: txHash });
  if (tx.from.toLowerCase() !== input.signer.toLowerCase()) return "WRONG_SIGNER";
  const [call, more] = buildCalls({ vault: input.vault, factory: input.factory }, input.action);
  return more || tx.to?.toLowerCase() !== call!.to.toLowerCase() || tx.input.toLowerCase() !== call!.data.toLowerCase() || tx.value !== 0n ? "WRONG_CALL" : null;
}

/**
 * Finds the transaction of a sent action when nobody has told us its hash, for example because the owner closed the
 * page. It looks for the event the action leaves behind and accepts only the exact call from the exact wallet.
 * `claimed` holds the transactions that already belong to other requests, so one transaction never proves two.
 */
export async function findTransaction(client: ChainClient, input: Omit<VerifyInput, "txHash"> & { fromBlock: bigint; claimed: ReadonlySet<string> }): Promise<Hex | null> {
  await assertChain(client);
  const want = expectedEvents(input.action)[0]!;
  const range = { fromBlock: input.fromBlock, toBlock: await client.getBlockNumber() };
  if (want.from === "VAULT" && !input.vault) return null;
  const logs = want.from === "USDC"
    ? await client.getLogs({ address: USDC, event: approvalEvent, args: { owner: input.signer, ...(input.vault ? { spender: input.vault } : {}) }, ...range })
    : await client.getLogs({ address: want.from === "VAULT" ? input.vault! : input.factory, ...range });
  for (const l of eventsOf(want.from, input, logs)) {
    if (!matches(l, want) || input.claimed.has(l.transactionHash.toLowerCase())) continue;
    if ((await isAskedCall(client, input, l.transactionHash)) === null) return l.transactionHash;
  }
  return null;
}

/**
 * Did this exact action happen? Read from the RPC only; a transaction hash, an answer of Circle or the word of the
 * browser proves nothing (ADR-006 section 7). Checks: the chain, the receipt, who sent which call, the event from
 * this store's own vault with the exact values, and the state of the order in the contract.
 */
export async function verifyAction(client: ChainClient, input: VerifyInput): Promise<VerifyResult> {
  await assertChain(client);
  const { txHash } = input;
  if (!txHash) return { status: "PENDING", reason: "NOT_SEEN" };
  const receipt = await client.getTransactionReceipt({ hash: txHash }).catch((e) => {
    if (e instanceof TransactionReceiptNotFoundError || (e as Error).name === "TransactionReceiptNotFoundError") return null;
    throw e;
  });
  if (!receipt) return { status: "PENDING", reason: "NO_RECEIPT" };
  const at = { txHash, blockNumber: receipt.blockNumber };
  const review = (reason: string): VerifyResult => ({ status: "NEEDS_REVIEW", reason, ...at });
  const wrong = await isAskedCall(client, input, txHash);
  if (wrong) return review(wrong);
  if (receipt.status !== "success") return { status: "FAILED", reason: "REVERTED", ...at };

  const used = new Set<number>();
  let created: Address | null = null;
  for (const want of expectedEvents(input.action)) {
    const hit = eventsOf(want.from, input, receipt.logs).find((l) => !used.has(l.logIndex) && matches(l, want));
    if (!hit) return review(`EVENT_MISSING:${want.event}`);
    used.add(hit.logIndex);
    if (want.event === "VaultCreated") created = hit.args.vault as Address;
  }

  const after = AFTER[input.action.kind];
  if (after && input.vault && "id" in input.action) {
    const o = await readOrder(client, input.vault, input.action.id as Hex, receipt.blockNumber);
    // read at the end of the receipt's block: a later transaction in that block may already have moved the order on
    if (!after.some((x) => x === o.state || REACHABLE[x].includes(o.state))) return review("STATE_MISMATCH");
    if ("amount" in input.action && o.amount !== BigInt(input.action.amount)) return review("AMOUNT_MISMATCH");
    if ("supplier" in input.action && o.supplier !== input.action.supplier.toLowerCase()) return review("SUPPLIER_MISMATCH");
    if (input.action.kind === "AUTHORIZE_ORDER" && o.termsHash.toLowerCase() !== input.action.termsHash.toLowerCase()) return review("TERMS_MISMATCH");
  }
  return { status: "CONFIRMED", ...at, gasCostNative: receipt.gasUsed * receipt.effectiveGasPrice, vault: created };
}
