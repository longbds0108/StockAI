/** Order states of MerchantVault, in the order of its enum. No imports: usable anywhere. */
export const ESCROW_STATES = ["None", "Authorized", "Funded", "Confirmed", "Shipped", "Disputed", "Settled", "Refunded", "PartiallySettled", "Revoked"] as const;
export type EscrowState = (typeof ESCROW_STATES)[number];
/** money of the order is locked in the vault */
export const HOLDS_ESCROW: ReadonlySet<string> = new Set<EscrowState>(["Funded", "Confirmed", "Shipped", "Disputed"]);
/** the order can never change again */
export const ENDED: ReadonlySet<string> = new Set<EscrowState>(["Settled", "Refunded", "PartiallySettled", "Revoked"]);

/** states of one requested signature or executor transaction (ADR-006 section 6) */
export const OPERATION_STATES = ["CREATED", "SIGNING", "SUBMITTED", "CONFIRMED", "CANCELED", "FAILED", "NEEDS_REVIEW"] as const;
export type OperationState = (typeof OPERATION_STATES)[number];
export const OPERATION_OPEN: ReadonlySet<string> = new Set<OperationState>(["CREATED", "SIGNING", "SUBMITTED"]);
