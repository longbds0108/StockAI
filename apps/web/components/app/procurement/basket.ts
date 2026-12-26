import type { BuyPlan } from "@/lib/server/services/buy-plan";

type Offer = BuyPlan["offers"][number];
export type Basket = { productId: string; qty: string }[];

const whole = (s: string) => (/^\d{1,9}$/.test(s.trim()) ? BigInt(s.trim()) : null);

/** The same goods at one supplier: what they have, what they lack, and the landed total. Null while a quantity is unclear. */
export function priceBasket(offer: Offer, basket: Basket) {
  const byId = new Map(offer.lines.map((l) => [l.productId, l]));
  const lines = basket.flatMap((b) => (byId.has(b.productId) ? [{ ...byId.get(b.productId)!, qty: b.qty }] : []));
  const goods = lines.reduce<bigint | null>((sum, l) => {
    const n = whole(l.qty);
    return sum === null || n === null ? null : sum + n * BigInt(l.unitPriceMinor);
  }, 0n);
  const any = lines.some((l) => (whole(l.qty) ?? 0n) > 0n);
  return {
    lines,
    lacks: basket.filter((b) => !byId.has(b.productId)).map((b) => b.productId),
    tooFew: lines.filter((l) => { const n = whole(l.qty); return n !== null && n > 0n && n < BigInt(l.moq); }).map((l) => l.productId),
    goods,
    total: goods === null ? null : goods + BigInt(offer.shippingFeeMinor),
    any,
    leadDays: lines.length ? Math.max(...lines.map((l) => l.leadDays)) : 0,
  };
}

/** The offer to start with: most of the wanted goods, then the lowest total at the quantities the supplier accepts. */
export function bestOffer(offers: Offer[], needs: { productId: string; qty: number }[]): Offer | undefined {
  const scored = offers.map((o) => {
    const p = priceBasket(o, startBasket(o, needs));
    return { o, n: p.lines.length, total: p.total ?? 0n };
  });
  return scored.sort((a, b) => b.n - a.n || (a.total < b.total ? -1 : a.total > b.total ? 1 : a.o.id.localeCompare(b.o.id)))[0]?.o;
}

/** The suggested goods this supplier sells, never under their minimum; without a suggestion, a one-line quote as it is. */
export function startBasket(offer: Offer, needs: { productId: string; qty: number }[]): Basket {
  const wanted = needs.flatMap((n) => {
    const l = offer.lines.find((x) => x.productId === n.productId);
    return l ? [{ productId: n.productId, qty: String(Math.max(n.qty, l.moq)) }] : [];
  });
  if (wanted.length > 0) return wanted;
  return offer.lines.length === 1 ? [{ productId: offer.lines[0]!.productId, qty: String(offer.lines[0]!.moq) }] : [];
}
