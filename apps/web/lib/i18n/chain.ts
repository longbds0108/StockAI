import type { ActionKind } from "@stockai/chain";
import type { EscrowState, OperationState } from "@stockai/chain/states";

/** Label tables of the vault and escrow screens. Values are message keys. */
const keys = <K extends string>(prefix: string, names: readonly K[]) => Object.fromEntries(names.map((n) => [n, `${prefix}.${n}`])) as Record<K, string>;

export const KIND_LABEL = keys<ActionKind>("chain.kind", [
  "CREATE_VAULT", "APPROVE_DEPOSIT", "DEPOSIT", "WITHDRAW", "SET_POLICY", "SET_SUPPLIER", "SET_EXECUTOR", "FREEZE", "UNFREEZE", "AUTHORIZE_ORDER", "REVOKE_ORDER", "FUND_ORDER", "ACCEPT_RECEIPT",
  "OPEN_DISPUTE", "ESCALATE_OVERDUE", "REFUND_EXPIRED", "PROPOSE_CANCEL", "ACCEPT_CANCEL", "PROPOSE_SETTLEMENT", "CONFIRM_ORDER", "REJECT_ORDER", "MARK_SHIPPED", "ACCEPT_SETTLEMENT", "RESOLVE_DISPUTE",
]) as Record<string, string>;

const OPERATION: readonly OperationState[] = ["CREATED", "SIGNING", "SUBMITTED", "CONFIRMED", "CANCELED", "FAILED", "NEEDS_REVIEW"];
export const OPERATION_LABEL = keys("chain.op", OPERATION) as Record<string, string>;
export const OPERATION_TONE: Record<string, string> = { CREATED: "neutral", SIGNING: "neutral", SUBMITTED: "warning", CONFIRMED: "success", CANCELED: "neutral", FAILED: "danger", NEEDS_REVIEW: "warning" };

const ESCROW: readonly EscrowState[] = ["None", "Authorized", "Funded", "Confirmed", "Shipped", "Disputed", "Settled", "Refunded", "PartiallySettled", "Revoked"];
export const ESCROW_LABEL = keys("chain.escrow", ESCROW) as Record<string, string>;
export const ESCROW_TONE: Record<string, string> = { None: "neutral", Authorized: "warning", Funded: "warning", Confirmed: "warning", Shipped: "warning", Disputed: "danger", Settled: "success", Refunded: "neutral", PartiallySettled: "success", Revoked: "neutral" };

/** every event of the two contracts */
export const EVENT_LABEL = keys("chain.event", [
  "VaultCreated", "Deposited", "Withdrawn", "PolicyUpdated", "SupplierUpdated", "ExecutorChanged", "FreezeChanged", "OrderAuthorized", "OrderFunded", "OrderConfirmed", "OrderRejected", "OrderShipped",
  "OrderSettled", "OrderPartiallySettled", "OrderRefunded", "OrderRevoked", "DisputeOpened", "DisputeResolved", "CancelProposed", "CancelAccepted", "SettlementProposed", "SettlementAccepted",
]) as Record<string, string>;

/** the contract's own refusals, by the name of its error */
export const REFUSAL_TEXT = keys("chain.no", [
  "Unauthorized", "InvalidAddress", "InvalidAmount", "AmountOutOfRange", "InvalidHash", "InvalidPolicy", "InvalidDeadline", "InvalidState", "DuplicateOrder", "StaleAuthorization", "DeadlinePassed", "DeadlineNotReached",
  "SupplierNotAllowed", "OrderCapExceeded", "DailyCapExceeded", "PeriodCapExceeded", "LockedCapExceeded", "InsufficientAvailable", "Insolvent", "TransferMismatch", "Frozen", "ProposalExpired", "ProposalMismatch", "Unknown",
]) as Record<string, string>;

/** why an operation did not succeed */
export const OUTCOME_TEXT: Record<string, string> = {
  NOT_SEEN: "chain.err.NOT_SEEN", NO_RECEIPT: "chain.err.NOT_SEEN", REVERTED: "chain.err.REVERTED",
  AMOUNT_MISMATCH: "chain.err.MISMATCH", STATE_MISMATCH: "chain.err.MISMATCH", SUPPLIER_MISMATCH: "chain.err.MISMATCH", TERMS_MISMATCH: "chain.err.MISMATCH", WRONG_CALL: "chain.err.MISMATCH", WRONG_SIGNER: "chain.err.MISMATCH",
  STORE_HAS_ANOTHER_VAULT: "chain.err.MISMATCH", VAULT_OF_ANOTHER_STORE: "chain.err.MISMATCH",
  PROVIDER_STUCK: "chain.err.PROVIDER_STUCK", NOT_APPROVED: "chain.err.NOT_APPROVED", REFUSED_BY_PROVIDER: "chain.err.REFUSED_BY_PROVIDER", WAITING_FOR_RECEIPT: "chain.err.WAITING", NO_ANSWER: "chain.err.WAITING", NOT_AUTHORIZED_YET: "chain.err.WAITING", TOO_MANY_ATTEMPTS: "chain.err.TOO_MANY_ATTEMPTS", REPLACED: "chain.err.REPLACED",
};
/** The worker stores "CODE" or "REFUSED:ErrorName"; both have a readable text. */
export function outcomeKey(error: string): string {
  const parts = error.split(/[:,\s]+/);
  for (const p of parts) if (REFUSAL_TEXT[p]) return REFUSAL_TEXT[p];
  for (const p of parts) if (OUTCOME_TEXT[p]) return OUTCOME_TEXT[p];
  return "chain.err.OTHER";
}

export const DIFFERENCE_LABEL = keys("chain.diff", ["BALANCE_BELOW_LEDGER", "EVENTS_SUM", "ORDER_STATE", "ORDER_TERMS", "UNKNOWN_ORDER", "NOT_SYNCED"]) as Record<string, string>;
