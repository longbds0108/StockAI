/**
 * Purchasing budget (specification 5.4). Pure rules; amounts are minor units of USDC.
 *
 *   spendable = available − unpaid commitments − reserve
 *
 * "Available" is the owner's estimate, or the free balance of the vault when there is one. It is never called a bank
 * balance. Spendable may be negative: then nothing new fits, and the owner sees by how much.
 */
export type Budget = { availableMinor: bigint; commitmentsMinor: bigint; reserveMinor: bigint };
export const spendable = (b: Budget): bigint => b.availableMinor - b.commitmentsMinor - b.reserveMinor;

export type PlanItem = { id: string; costMinor: bigint | null };
/** FITS: can be bought with what is left. OVER: does not fit. UNKNOWN: no USDC price yet. */
export type PlanStatus = "FITS" | "OVER" | "UNKNOWN";

/**
 * Goes through the suggestions in the given order (most urgent first) and keeps what still fits. A later, cheaper
 * suggestion may fit after an expensive one did not. Quantities are never reduced: the person decides.
 */
export function planWithinBudget(items: readonly PlanItem[], limitMinor: bigint | null): { status: Map<string, PlanStatus>; totalMinor: bigint; fitsMinor: bigint; unknown: number } {
  const status = new Map<string, PlanStatus>();
  let left = limitMinor;
  let total = 0n;
  let fits = 0n;
  let unknown = 0;
  for (const i of items) {
    if (i.costMinor === null) {
      status.set(i.id, "UNKNOWN");
      unknown += 1;
      continue;
    }
    total += i.costMinor;
    if (left !== null && i.costMinor > left) {
      status.set(i.id, "OVER");
      continue;
    }
    if (left !== null) left -= i.costMinor;
    fits += i.costMinor;
    status.set(i.id, "FITS");
  }
  return { status, totalMinor: total, fitsMinor: fits, unknown };
}
