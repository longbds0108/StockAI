/**
 * Escrow port for M4 (ADR-001). M3 defines the interface only: no locking, release or refund is simulated,
 * and the disabled adapter below is the only implementation in this milestone.
 */
export type EscrowRef = { chainId: 5042002; orderRef: string };

export interface EscrowPort {
  /** the order's on-chain state, if any (M4) */
  describe(orderId: string): Promise<{ state: "NONE" | "AUTHORIZED" | "FUNDED" | "CONFIRMED" | "SHIPPED" | "SETTLED" | "REFUNDED" | "DISPUTED" }>;
}

export const disabledEscrow: EscrowPort = {
  async describe() {
    return { state: "NONE" };
  },
};
