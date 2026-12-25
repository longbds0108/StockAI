/** Weights of spec 5.4, in percent */
export const SCORE_WEIGHTS = { cost: 50, lead: 30, reliability: 20 } as const;

type Offer = { landed: bigint; leadDays: number; eligible: boolean; supplierName: string; /** 0 to 100, null = not enough history */ reliability: number | null };
export type OfferScore = { total: number; cost: number; lead: number; reliability: number | null; /** the supplier's reliability is unknown: scored on cost and time alone */ partial: boolean };

/**
 * Scores offers for one product and quantity against the best eligible one: the cheapest gets the full cost part, one
 * that costs twice as much gets half. Delivery time counts the day of the order, so 0 days does not divide by zero.
 * A supplier without enough history gets no invented reliability: the two known parts are scaled to 100 and the result
 * is marked partial. Offers below the minimum quantity come last. Money is compared as bigint.
 */
export function scoreOffers<T extends Offer>(offers: T[]): (T & { score: OfferScore })[] {
  const pool = offers.some((o) => o.eligible) ? offers.filter((o) => o.eligible) : offers;
  const cheapest = pool.reduce((m, o) => (o.landed < m ? o.landed : m), pool[0]?.landed ?? 0n);
  const fastest = Math.min(...pool.map((o) => o.leadDays));
  const round = (x: number) => Math.round(x * 10) / 10;
  return offers
    .map((o) => {
      const cost = o.landed <= cheapest ? 100 : Number((cheapest * 1000n) / o.landed) / 10;
      const lead = Math.min(100, (100 * (fastest + 1)) / (o.leadDays + 1));
      const w = SCORE_WEIGHTS;
      const known = cost * w.cost + lead * w.lead;
      const total = o.reliability === null ? known / (w.cost + w.lead) : (known + o.reliability * w.reliability) / 100;
      return { ...o, score: { total: round(total), cost: round(cost), lead: round(lead), reliability: o.reliability, partial: o.reliability === null } };
    })
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        b.score.total - a.score.total ||
        (a.landed < b.landed ? -1 : a.landed > b.landed ? 1 : 0) ||
        a.leadDays - b.leadDays ||
        a.supplierName.localeCompare(b.supplierName, "en"),
    );
}
