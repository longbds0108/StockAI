import { SETTLEMENT_CURRENCY } from "@stockai/shared";
import { ARC_TESTNET_CHAIN_ID } from "../env";

/**
 * What an order would settle for in USDC on Arc Testnet (ADR-005). Only an order priced in USDC has a settlement
 * amount: its own total. A total in another currency is never converted at a reference rate to make a payment; the
 * supplier has to quote in USDC first. Nothing is paid in this milestone.
 */
export type Settlement =
  | { currency: "USDC"; chainId: 5042002; exact: true; minor: string }
  | { currency: "USDC"; chainId: 5042002; exact: false; minor: null; reason: "QUOTE_NOT_IN_USDC" };

export function settlementOf(order: { currency: string; totalMinor: bigint }): Settlement {
  const base = { currency: SETTLEMENT_CURRENCY as "USDC", chainId: ARC_TESTNET_CHAIN_ID as 5042002 };
  return order.currency === SETTLEMENT_CURRENCY
    ? { ...base, exact: true, minor: order.totalMinor.toString() }
    : { ...base, exact: false, minor: null, reason: "QUOTE_NOT_IN_USDC" };
}
