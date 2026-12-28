/**
 * What still stands between an order and its payment from the vault, in the order it is solved. Only a preview: the
 * server simulates the call before anyone signs, and the vault itself has the last word (ADR-006).
 */
export type PayGap = "VAULT" | "FROZEN" | "SUPPLIER_WALLET" | "SUPPLIER_ALLOW" | "TOO_LARGE" | "BALANCE" | "LIMIT_ORDER" | "LIMIT_DAY" | "LIMIT_PERIOD" | "LIMIT_LOCKED";

export type VaultFigures = {
  freeMinor: string; lockedMinor: string; spentTodayMinor: string; spentPeriodMinor: string;
  maxOrderMinor: string; maxDailyMinor: string; maxPeriodMinor: string; maxLockedMinor: string;
  frozen: boolean; dayEnd: string; periodEnd: string;
};

export function payGaps(i: { amountMinor: string; vault: VaultFigures | null; ceilingMinor: string | null; wallet: { allowed: boolean } | null; now: number }): PayGap[] {
  const amount = BigInt(i.amountMinor);
  const gaps: PayGap[] = [];
  // no wallet or limits can help an order that is larger than this vault ever pays
  if (i.ceilingMinor !== null && amount > BigInt(i.ceilingMinor)) gaps.push("TOO_LARGE");
  const v = i.vault;
  if (!v || v.maxOrderMinor === "0") gaps.push("VAULT");
  else if (v.frozen) gaps.push("FROZEN");
  if (!i.wallet) gaps.push("SUPPLIER_WALLET");
  else if (!i.wallet.allowed) gaps.push("SUPPLIER_ALLOW");
  if (v && v.maxOrderMinor !== "0") {
    // the counters belong to the day and the 30 days they were read in
    const today = Date.parse(v.dayEnd) > i.now ? BigInt(v.spentTodayMinor) : 0n;
    const period = Date.parse(v.periodEnd) > i.now ? BigInt(v.spentPeriodMinor) : 0n;
    if (amount > BigInt(v.freeMinor)) gaps.push("BALANCE");
    if (amount > BigInt(v.maxOrderMinor)) gaps.push("LIMIT_ORDER");
    if (today + amount > BigInt(v.maxDailyMinor)) gaps.push("LIMIT_DAY");
    if (period + amount > BigInt(v.maxPeriodMinor)) gaps.push("LIMIT_PERIOD");
    if (BigInt(v.lockedMinor) + amount > BigInt(v.maxLockedMinor)) gaps.push("LIMIT_LOCKED");
  }
  return gaps;
}
