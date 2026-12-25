import { parseEventLogs, type Address, type Hex, type Log, TransactionReceiptNotFoundError } from "viem";
import { factoryAbi, vaultAbi } from "./abi";
import { buildCalls, expectedEvents, type VaultAction } from "./calls";
import { assertChain, readOrder, type ChainClient } from "./client";
import { ENTRY_POINT } from "./constants";
import type { EscrowState } from "./states";

const userOperationEvent = [{
  type: "event", name: "UserOperationEvent",
  inputs: [
    { name: "userOpHash", type: "bytes32", indexed: true }, { name: "sender", type: "address", indexed: true }, { name: "paymaster", type: "address", indexed: true },
    { name: "nonce", type: "uint256" }, { name: "success", type: "bool" }, { name: "actualGasCost", type: "uint256" }, { name: "actualGasUsed", type: "uint256" },
  ],
}] as const;

export type VerifyInput = {
  action: VaultAction;
  /** USER_OPERATION: the owner's smart wallet through the entry point. TRANSACTION: a plain wallet, such as the executor */
  via: "USER_OPERATION" | "TRANSACTION";
  signer: Address;
  vault: Address | null;
  factory: Address;
  txHash: Hex | null;
  userOpHash: Hex | null;
  /** where to look for the user operation when only its hash is known */
  fromBlock?: bigint;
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

/**
 * Did this exact action happen? Read from the RPC only; a transaction hash, an answer of Circle or the word of the
 * browser proves nothing (ADR-006 section 7). Checks: the chain, the receipt, the wallet operation inside it, the
 * event from this store's own vault with the exact values, and the state of the order in the contract.
 */
export async function verifyAction(client: ChainClient, input: VerifyInput): Promise<VerifyResult> {
  await assertChain(client);
  let txHash = input.txHash;
  if (!txHash && input.userOpHash) {
    const head = await client.getBlockNumber();
    const from = input.fromBlock ?? (head > 5_000n ? head - 5_000n : 0n);
    const logs = await client.getLogs({ address: ENTRY_POINT, event: userOperationEvent[0], args: { userOpHash: input.userOpHash }, fromBlock: from, toBlock: head });
    txHash = logs[0]?.transactionHash ?? null;
  }
  if (!txHash) return { status: "PENDING", reason: "NOT_SEEN" };
  const receipt = await client.getTransactionReceipt({ hash: txHash }).catch((e) => {
    if (e instanceof TransactionReceiptNotFoundError || (e as Error).name === "TransactionReceiptNotFoundError") return null;
    throw e;
  });
  if (!receipt) return { status: "PENDING", reason: "NO_RECEIPT" };
  const at = { txHash, blockNumber: receipt.blockNumber };
  const review = (reason: string): VerifyResult => ({ status: "NEEDS_REVIEW", reason, ...at });
  if (receipt.status !== "success") return { status: "FAILED", reason: "REVERTED", ...at };

  let logs: Log[] = receipt.logs;
  let gas = receipt.gasUsed * receipt.effectiveGasPrice;
  if (input.via === "USER_OPERATION") {
    const ops = parseEventLogs({ abi: userOperationEvent, logs: receipt.logs, strict: true }).filter((l) => l.address.toLowerCase() === ENTRY_POINT.toLowerCase());
    const i = ops.findIndex((l) => (input.userOpHash ? l.args.userOpHash.toLowerCase() === input.userOpHash.toLowerCase() : l.args.sender.toLowerCase() === input.signer.toLowerCase()));
    const mine = ops[i];
    if (!mine) return review("NO_USER_OPERATION");
    if (mine.args.sender.toLowerCase() !== input.signer.toLowerCase()) return review("WRONG_SIGNER");
    // the transaction of a bundler succeeds even when the operation inside it failed
    if (!mine.args.success) return { status: "FAILED", reason: "OPERATION_REVERTED", ...at };
    // one bundle can hold several operations: only the logs between the previous operation's event and this one belong to it
    const start = i > 0 ? ops[i - 1]!.logIndex : -1;
    logs = receipt.logs.filter((l) => l.logIndex! > start && l.logIndex! < mine.logIndex);
    gas = mine.args.actualGasCost;
  } else if (receipt.from.toLowerCase() !== input.signer.toLowerCase()) return review("WRONG_SIGNER");
  else {
    // a plain transaction must be the very call that was asked for
    const tx = await client.getTransaction({ hash: txHash });
    const [call, more] = buildCalls({ vault: input.vault, factory: input.factory }, input.action);
    if (more || tx.to?.toLowerCase() !== call!.to.toLowerCase() || tx.input.toLowerCase() !== call!.data.toLowerCase() || tx.value !== 0n) return review("WRONG_CALL");
  }

  const vaultLogs = input.vault ? parseEventLogs({ abi: vaultAbi, logs, strict: true }).filter((l) => l.address.toLowerCase() === input.vault!.toLowerCase()) : [];
  const factoryLogs = parseEventLogs({ abi: factoryAbi, logs, strict: true }).filter((l) => l.address.toLowerCase() === input.factory.toLowerCase());
  const used = new Set<number>();
  let created: Address | null = null;
  for (const want of expectedEvents(input.action)) {
    const pool = (want.from === "VAULT" ? vaultLogs : factoryLogs) as unknown as { eventName: string; logIndex: number; args: Record<string, unknown> }[];
    const hit = pool.find((l) => !used.has(l.logIndex) && l.eventName === want.event && Object.entries(want.args).every(([k, v]) => lower(l.args[k]) === lower(v)));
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
  return { status: "CONFIRMED", ...at, gasCostNative: gas, vault: created };
}
