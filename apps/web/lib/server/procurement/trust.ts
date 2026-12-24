/**
 * Supplier trust score (spec B7). Published formula; no score is shown below the minimum sample.
 *
 *   verified     orders with goods received and status RECEIVED or CLOSED
 *   onTime       verified orders whose first receipt is on or before the expected delivery date
 *   fullQty      verified orders where every line was delivered in full (no short line)
 *   confirmed    orders the supplier has confirmed (directly or recorded by the owner)
 *   completed    confirmed orders that reached RECEIVED or CLOSED with every line delivered in full
 *   canceledAfterConfirm  confirmed orders later CANCELED
 *
 *   onTimeRate        = onTime / verified
 *   fullQtyRate       = fullQty / verified
 *   completionRate    = completed / confirmed
 *   cancellationRate  = canceledAfterConfirm / confirmed
 *
 *   score = round(100 × (0.35·onTimeRate + 0.30·fullQtyRate + 0.20·completionRate + 0.15·(1 − cancellationRate)))
 *
 * A score is produced only when verified ≥ 5 AND confirmed ≥ 5. Otherwise the state is INSUFFICIENT_EVIDENCE and
 * no number is shown. Complaints (disputes) are counted and shown next to the score; they are not in the formula.
 */
export const TRUST_MIN_SAMPLE = 5;
export const TRUST_WEIGHTS = { onTime: 0.35, fullQty: 0.3, completion: 0.2, noCancellation: 0.15 } as const;
export const TRUST_FORMULA =
  "score = round(100 × (0.35·onTimeRate + 0.30·fullQtyRate + 0.20·completionRate + 0.15·(1 − cancellationRate))); shown only when verified ≥ 5 and confirmed ≥ 5";

export type TrustCounts = {
  verified: number;
  onTime: number;
  fullQty: number;
  confirmed: number;
  completed: number;
  canceledAfterConfirm: number;
  complaints: number;
};

export type TrustResult = {
  state: "SCORED" | "INSUFFICIENT_EVIDENCE";
  score: number | null;
  transactionCount: number;
  confirmedCount: number;
  rates: { onTime: number | null; fullQty: number | null; completion: number | null; cancellation: number | null };
  complaints: number;
  minSample: number;
  formula: string;
};

const rate = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 1000 : null);

export function computeTrust(c: TrustCounts): TrustResult {
  const rates = {
    onTime: rate(c.onTime, c.verified),
    fullQty: rate(c.fullQty, c.verified),
    completion: rate(c.completed, c.confirmed),
    cancellation: rate(c.canceledAfterConfirm, c.confirmed),
  };
  const enough = c.verified >= TRUST_MIN_SAMPLE && c.confirmed >= TRUST_MIN_SAMPLE;
  const score =
    enough && rates.onTime !== null && rates.fullQty !== null && rates.completion !== null && rates.cancellation !== null
      ? Math.round(
          100 *
            (TRUST_WEIGHTS.onTime * rates.onTime +
              TRUST_WEIGHTS.fullQty * rates.fullQty +
              TRUST_WEIGHTS.completion * rates.completion +
              TRUST_WEIGHTS.noCancellation * (1 - rates.cancellation)),
        )
      : null;
  return {
    state: score === null ? "INSUFFICIENT_EVIDENCE" : "SCORED",
    score,
    transactionCount: c.verified,
    confirmedCount: c.confirmed,
    rates,
    complaints: c.complaints,
    minSample: TRUST_MIN_SAMPLE,
    formula: TRUST_FORMULA,
  };
}
