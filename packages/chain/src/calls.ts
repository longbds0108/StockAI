import { encodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import { factoryAbi, vaultAbi } from "./abi";
import { USDC } from "./constants";

/**
 * Everything StockAI can ever ask a wallet to sign, as a closed list. The server and the browser build the calls with
 * this same function from the same readable fields; the browser signs only when both results are equal.
 * There is no generic call, no free recipient and no native value.
 */
export type VaultAction =
  | { kind: "CREATE_VAULT"; owner: string; executor: string; resolver: string }
  /** lets the vault take exactly this amount of USDC; the deposit that follows uses it up */
  | { kind: "APPROVE_DEPOSIT"; amount: string }
  | { kind: "DEPOSIT"; amount: string }
  | { kind: "WITHDRAW"; amount: string }
  | { kind: "SET_POLICY"; maxOrder: string; maxDaily: string; maxPeriod: string; maxLocked: string }
  | { kind: "SET_SUPPLIER"; supplier: string; allowed: boolean }
  | { kind: "SET_EXECUTOR"; executor: string }
  | { kind: "FREEZE" }
  | { kind: "UNFREEZE" }
  | { kind: "AUTHORIZE_ORDER"; id: string; supplier: string; amount: string; termsHash: string; authExpiry: number; confirmDeadline: number; shipDeadline: number; inspectionDeadline: number }
  | { kind: "REVOKE_ORDER"; id: string }
  | { kind: "FUND_ORDER"; id: string; supplier: string; amount: string }
  | { kind: "ACCEPT_RECEIPT"; id: string; supplier: string; amount: string }
  | { kind: "OPEN_DISPUTE"; id: string; evidenceHash: string }
  | { kind: "ESCALATE_OVERDUE"; id: string }
  | { kind: "REFUND_EXPIRED"; id: string }
  | { kind: "PROPOSE_CANCEL"; id: string; expiry: number }
  | { kind: "ACCEPT_CANCEL"; id: string; nonce: string }
  | { kind: "PROPOSE_SETTLEMENT"; id: string; supplierAmount: string; expiry: number }
  // the supplier's own wallet
  | { kind: "CONFIRM_ORDER"; id: string }
  | { kind: "REJECT_ORDER"; id: string }
  | { kind: "MARK_SHIPPED"; id: string; proofHash: string }
  | { kind: "ACCEPT_SETTLEMENT"; id: string; nonce: string; supplierAmount: string }
  // the resolver's wallet
  | { kind: "RESOLVE_DISPUTE"; id: string; supplierAmount: string; decisionHash: string };
export type ActionKind = VaultAction["kind"];
export type Call = { to: Address; data: Hex };
/** where the calls go; the vault is unknown only while it is being created */
export type CallTarget = { vault: string | null; factory: string };

export const OWNER_KINDS: readonly ActionKind[] = [
  "CREATE_VAULT", "APPROVE_DEPOSIT", "DEPOSIT", "WITHDRAW", "SET_POLICY", "SET_SUPPLIER", "SET_EXECUTOR", "FREEZE", "UNFREEZE", "AUTHORIZE_ORDER", "REVOKE_ORDER",
  "ACCEPT_RECEIPT", "OPEN_DISPUTE", "ESCALATE_OVERDUE", "REFUND_EXPIRED", "PROPOSE_CANCEL", "ACCEPT_CANCEL", "PROPOSE_SETTLEMENT",
];

const units = (v: string) => {
  if (!/^\d{1,30}$/.test(v)) throw new Error("INVALID_AMOUNT");
  return BigInt(v);
};
const b32 = (v: string): Hex => {
  if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error("INVALID_HASH");
  return v.toLowerCase() as Hex;
};
const addr = (v: string): Address => getAddress(v);

/** One action is one call: the owner's wallet is a plain account, and a plain account sends one call per transaction. */
export function buildCalls(target: CallTarget, a: VaultAction): Call[] {
  if (a.kind === "CREATE_VAULT") {
    return [{ to: addr(target.factory), data: encodeFunctionData({ abi: factoryAbi, functionName: "createVault", args: [addr(a.owner), addr(a.executor), addr(a.resolver)] }) }];
  }
  if (!target.vault) throw new Error("NO_VAULT");
  const vault = addr(target.vault);
  const one = (data: Hex): Call[] => [{ to: vault, data }];
  const abi = vaultAbi;
  switch (a.kind) {
    // exactly this amount: nothing is left approved after the deposit
    case "APPROVE_DEPOSIT": return [{ to: USDC, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [vault, units(a.amount)] }) }];
    case "DEPOSIT": return one(encodeFunctionData({ abi, functionName: "deposit", args: [units(a.amount)] }));
    case "WITHDRAW": return one(encodeFunctionData({ abi, functionName: "withdrawFree", args: [units(a.amount)] }));
    case "SET_POLICY": return one(encodeFunctionData({ abi, functionName: "setPolicy", args: [units(a.maxOrder), units(a.maxDaily), units(a.maxPeriod), units(a.maxLocked)] }));
    case "SET_SUPPLIER": return one(encodeFunctionData({ abi, functionName: "setSupplier", args: [addr(a.supplier), a.allowed] }));
    case "SET_EXECUTOR": return one(encodeFunctionData({ abi, functionName: "setExecutor", args: [addr(a.executor)] }));
    case "FREEZE": return one(encodeFunctionData({ abi, functionName: "freezeNew" }));
    case "UNFREEZE": return one(encodeFunctionData({ abi, functionName: "unfreezeNew" }));
    case "AUTHORIZE_ORDER":
      return one(encodeFunctionData({
        abi, functionName: "authorizeOrder",
        args: [b32(a.id), addr(a.supplier), units(a.amount), b32(a.termsHash), BigInt(a.authExpiry), BigInt(a.confirmDeadline), BigInt(a.shipDeadline), BigInt(a.inspectionDeadline)],
      }));
    case "REVOKE_ORDER": return one(encodeFunctionData({ abi, functionName: "revokeOrder", args: [b32(a.id)] }));
    case "FUND_ORDER": return one(encodeFunctionData({ abi, functionName: "fundOrder", args: [b32(a.id)] }));
    case "ACCEPT_RECEIPT": return one(encodeFunctionData({ abi, functionName: "acceptReceipt", args: [b32(a.id)] }));
    case "OPEN_DISPUTE": return one(encodeFunctionData({ abi, functionName: "openDispute", args: [b32(a.id), b32(a.evidenceHash)] }));
    case "ESCALATE_OVERDUE": return one(encodeFunctionData({ abi, functionName: "escalateOverdue", args: [b32(a.id)] }));
    case "REFUND_EXPIRED": return one(encodeFunctionData({ abi, functionName: "refundExpired", args: [b32(a.id)] }));
    case "PROPOSE_CANCEL": return one(encodeFunctionData({ abi, functionName: "proposeCancel", args: [b32(a.id), BigInt(a.expiry)] }));
    case "ACCEPT_CANCEL": return one(encodeFunctionData({ abi, functionName: "acceptCancel", args: [b32(a.id), units(a.nonce)] }));
    case "PROPOSE_SETTLEMENT": return one(encodeFunctionData({ abi, functionName: "proposeSettlement", args: [b32(a.id), units(a.supplierAmount), BigInt(a.expiry)] }));
    case "CONFIRM_ORDER": return one(encodeFunctionData({ abi, functionName: "confirmOrder", args: [b32(a.id)] }));
    case "REJECT_ORDER": return one(encodeFunctionData({ abi, functionName: "rejectOrder", args: [b32(a.id)] }));
    case "MARK_SHIPPED": return one(encodeFunctionData({ abi, functionName: "markShipped", args: [b32(a.id), b32(a.proofHash)] }));
    case "ACCEPT_SETTLEMENT": return one(encodeFunctionData({ abi, functionName: "acceptSettlement", args: [b32(a.id), units(a.nonce), units(a.supplierAmount)] }));
    case "RESOLVE_DISPUTE": return one(encodeFunctionData({ abi, functionName: "resolveDispute", args: [b32(a.id), units(a.supplierAmount), b32(a.decisionHash)] }));
  }
}

export const sameCalls = (a: readonly { to: string; data: string }[], b: readonly { to: string; data: string }[]): boolean =>
  a.length === b.length && a.every((c, i) => c.to.toLowerCase() === b[i]!.to.toLowerCase() && c.data.toLowerCase() === b[i]!.data.toLowerCase());

type Expected = { from: "VAULT" | "FACTORY" | "USDC"; event: string; args: Record<string, string | boolean> };
/** The events that prove an action happened as asked. Every one of them must be in the transaction. */
export function expectedEvents(a: VaultAction): Expected[] {
  const v = (event: string, args: Expected["args"] = {}): Expected => ({ from: "VAULT", event, args });
  switch (a.kind) {
    case "CREATE_VAULT": return [{ from: "FACTORY", event: "VaultCreated", args: { owner: a.owner, executor: a.executor, resolver: a.resolver } }];
    case "APPROVE_DEPOSIT": return [{ from: "USDC", event: "Approval", args: { value: a.amount } }];
    case "DEPOSIT": return [v("Deposited", { amount: a.amount })];
    case "WITHDRAW": return [v("Withdrawn", { amount: a.amount })];
    case "SET_POLICY": return [v("PolicyUpdated", { maxOrder: a.maxOrder, maxDaily: a.maxDaily, maxPeriod: a.maxPeriod, maxLocked: a.maxLocked })];
    case "SET_SUPPLIER": return [v("SupplierUpdated", { supplier: a.supplier, allowed: a.allowed })];
    case "SET_EXECUTOR": return [v("ExecutorChanged", { current: a.executor })];
    case "FREEZE": return [v("FreezeChanged", { frozen: true })];
    case "UNFREEZE": return [v("FreezeChanged", { frozen: false })];
    case "AUTHORIZE_ORDER": return [v("OrderAuthorized", { id: a.id, supplier: a.supplier, amount: a.amount, termsHash: a.termsHash })];
    case "REVOKE_ORDER": return [v("OrderRevoked", { id: a.id })];
    case "FUND_ORDER": return [v("OrderFunded", { id: a.id, supplier: a.supplier, amount: a.amount })];
    case "ACCEPT_RECEIPT": return [v("OrderSettled", { id: a.id, supplier: a.supplier, amount: a.amount })];
    case "OPEN_DISPUTE": return [v("DisputeOpened", { id: a.id, evidenceHash: a.evidenceHash })];
    case "ESCALATE_OVERDUE": return [v("DisputeOpened", { id: a.id })];
    case "REFUND_EXPIRED": return [v("OrderRefunded", { id: a.id })];
    case "PROPOSE_CANCEL": return [v("CancelProposed", { id: a.id })];
    case "ACCEPT_CANCEL": return [v("CancelAccepted", { id: a.id, nonce: a.nonce })];
    case "PROPOSE_SETTLEMENT": return [v("SettlementProposed", { id: a.id, supplierAmount: a.supplierAmount })];
    case "CONFIRM_ORDER": return [v("OrderConfirmed", { id: a.id })];
    case "REJECT_ORDER": return [v("OrderRejected", { id: a.id })];
    case "MARK_SHIPPED": return [v("OrderShipped", { id: a.id, proofHash: a.proofHash })];
    case "ACCEPT_SETTLEMENT": return [v("SettlementAccepted", { id: a.id, supplierAmount: a.supplierAmount })];
    case "RESOLVE_DISPUTE": return [v("DisputeResolved", { id: a.id, supplierAmount: a.supplierAmount })];
  }
}
