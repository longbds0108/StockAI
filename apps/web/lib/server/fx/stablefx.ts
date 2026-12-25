import { AppError } from "@stockai/shared";

/**
 * Port for converting one stablecoin into another, e.g. USDC → EURC (ADR-005). Interface only.
 *
 * Circle StableFX is a request-for-quote service with on-chain settlement on Arc. Circle opens it to vetted
 * institutions and issues the API key itself, so nothing here calls it, imitates a quote or produces a transaction.
 * An adapter needs its own milestone, Circle's approval, Arc Testnet only, and the owner's approval of every trade.
 */
export type StablecoinSwapRequest = { chainId: 5042002; from: string; to: string; fromMinor: bigint };
/** A firm offer from a liquidity provider. Not the same thing as a reference rate from the Exchange Rate Engine. */
export type StablecoinSwapQuote = { quoteId: string; toMinor: bigint; feeMinor: bigint; expiresAt: Date };

export interface StablecoinSwapPort {
  readonly enabled: boolean;
  quote(request: StablecoinSwapRequest): Promise<StablecoinSwapQuote>;
}

/** The only implementation in this milestone. */
export const disabledStablecoinSwap: StablecoinSwapPort = {
  enabled: false,
  async quote() {
    throw new AppError("FEATURE_DISABLED", "Stablecoin conversion is not available");
  },
};
