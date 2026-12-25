import { addDays, dayRange, diffDays, localToday, type YMD } from "./dates";
import { SOURCE_RANK, type SalesRow } from "./series";

/**
 * Sales a store did not record, estimated from two stock counts (spec 3.1.3). Pure and deterministic.
 *
 *   gone     = opening count + received + customer returns − supplier returns − shrinkage − closing count
 *   inferred = gone − sales recorded for days of the period (manual, POS, CSV; one figure per day)
 *
 * The figure exists only here, for the forecast. It is never written as a sale, never moves stock (the count already
 * did) and never becomes revenue. It is worked out again on every run, so a sale recorded later for one of these days,
 * a reversed count or a taken-back receipt changes it by itself.
 *
 * SALE lines and count adjustments of the ledger are left out on purpose: a sale that was taken from stock is part of
 * "gone" already, whether or not it has a sales figure. A line that was corrected counts as if it never happened.
 *
 * Nothing is inferred when the figures cannot carry it. The period then says why (issue).
 */
export type StockAnchor = {
  id: string;
  qty: number;
  /** when it was saved: the order of the ledger */
  recordedAt: Date;
  /** the time a person gave */
  at: Date;
};
export type GoodsMovement = { type: "RECEIPT" | "CUSTOMER_RETURN" | "SUPPLIER_RETURN" | "SHRINKAGE"; delta: number; recordedAt: Date; at: Date };
/** Standing counts and opening stock, and uncorrected goods movements, of one product. */
export type StockHistory = { timezone: string; anchors: StockAnchor[]; goods: GoodsMovement[] };

export type InferIssue =
  /** more stock than there can be, or more sales recorded than goods are gone */
  | "NEGATIVE"
  /** every day has recorded sales, and still more is gone: a loss or unrecorded sales; nobody knows which */
  | "UNEXPLAINED"
  /** the closing count was zero: the shelf was empty for an unknown time, so real demand is unknown */
  | "SOLD_OUT"
  /** the time given for a movement and the order of recording disagree about which side of a count it is on */
  | "UNCLEAR_ORDER"
  /** too far apart to say anything about single days */
  | "TOO_LONG"
  /** many times what this product usually sells: a wrong count or a wrong receipt is more likely */
  | "IMPLAUSIBLE";

export type InferredPeriod = {
  countId: string;
  from: YMD;
  to: YMD;
  days: number;
  opening: number;
  received: number;
  customerReturns: number;
  supplierReturns: number;
  shrinkage: number;
  closing: number;
  gone: number;
  recordedQty: number;
  recordedDays: number;
  /** 0 when there is an issue: see `difference` */
  inferredQty: number;
  inferredDays: number;
  /** gone − recorded, whatever it means */
  difference: number;
  issue: InferIssue | null;
};

export const INFER = {
  /** counts older than this are not read */
  lookbackDays: 120,
  /** longest gap between two counts */
  maxDays: 31,
  /** two counts closer than this are one: the later one put the earlier one right */
  minHours: 12,
  /** clocks and typing: differences below this are ignored */
  toleranceMinutes: 5,
  /** inferred per day against the usual level: above this factor, and above this quantity, it is not believed */
  maxFactor: 5,
  maxFactorMinQty: 5,
  /** the forecast looks at this many closed days when it uses inferred sales */
  windowDays: 28,
  /** inferred days needed before they replace the owner's own estimate */
  minDaysOverEstimate: 7,
  /** periods kept with a result, newest last */
  keepPeriods: 12,
} as const;

/** A count in the morning closes the day before; from noon on it closes its own day. */
function closesDay(at: Date, timezone: string): YMD {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(at));
  const day = localToday(timezone, at);
  return hour >= 12 ? day : addDays(day, -1);
}

export function inferSales(input: {
  history: StockHistory;
  rows: SalesRow[];
  /** units per day this product usually sells, when known */
  usual: number | null;
}): { rows: SalesRow[]; periods: InferredPeriod[] } {
  const { timezone } = input.history;
  const kept: (StockAnchor & { day: YMD })[] = [];
  for (const a of [...input.history.anchors].sort((x, y) => x.recordedAt.getTime() - y.recordedAt.getTime())) {
    const next = { ...a, day: closesDay(a.at, timezone) };
    const prev = kept.at(-1);
    if (prev && (next.day <= prev.day || a.at.getTime() - prev.at.getTime() < INFER.minHours * 3_600_000)) kept.pop();
    kept.push(next);
  }

  // one recorded figure per day: the same order of preference as the forecast
  const recorded = new Map<YMD, SalesRow>();
  for (const r of input.rows) {
    if (r.source === "INFERRED") continue;
    const w = recorded.get(r.date);
    if (!w || SOURCE_RANK[r.source] > SOURCE_RANK[w.source] || (r.source === w.source && r.version > w.version)) recorded.set(r.date, r);
  }

  const rows: SalesRow[] = [];
  const periods: InferredPeriod[] = [];
  const tolerance = INFER.toleranceMinutes * 60_000;
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1]!;
    const b = kept[i]!;
    const days = dayRange(addDays(a.day, 1), b.day);
    if (days.length === 0) continue;
    let unclear = false;
    const sum = { RECEIPT: 0, CUSTOMER_RETURN: 0, SUPPLIER_RETURN: 0, SHRINKAGE: 0 };
    for (const m of input.history.goods) {
      const inside = m.recordedAt > a.recordedAt && m.recordedAt < b.recordedAt;
      if (inside) sum[m.type] += Math.abs(m.delta);
      const t = m.at.getTime();
      const surelyIn = t > a.at.getTime() + tolerance && t < b.at.getTime() - tolerance;
      const surelyOut = t < a.at.getTime() - tolerance || t > b.at.getTime() + tolerance;
      if (inside ? surelyOut : surelyIn) unclear = true;
    }
    const gone = a.qty + sum.RECEIPT + sum.CUSTOMER_RETURN - sum.SUPPLIER_RETURN - sum.SHRINKAGE - b.qty;
    const known = days.flatMap((d) => recorded.get(d) ?? []);
    const open = days.filter((d) => !recorded.has(d));
    const recordedQty = known.reduce((s, r) => s + r.qty, 0);
    const difference = gone - recordedQty;
    const perDay = open.length > 0 ? difference / open.length : 0;

    let issue: InferIssue | null = null;
    if (unclear) issue = "UNCLEAR_ORDER";
    else if (difference < 0) issue = "NEGATIVE";
    else if (open.length === 0) issue = difference > 0 ? "UNEXPLAINED" : null;
    else if (diffDays(a.day, b.day) > INFER.maxDays) issue = "TOO_LONG";
    else if (b.qty === 0) issue = "SOLD_OUT";
    else if (input.usual !== null && perDay >= INFER.maxFactorMinQty && perDay > INFER.maxFactor * Math.max(input.usual, 1)) issue = "IMPLAUSIBLE";

    const usable = issue === null && open.length > 0;
    if (usable) {
      // whole units, spread evenly; the parts always add up to the difference
      open.forEach((date, k) => {
        const qty = Math.floor(((k + 1) * difference) / open.length) - Math.floor((k * difference) / open.length);
        rows.push({ date, qty, source: "INFERRED", stockoutFlag: false, version: 1, provenance: `count:${b.id}` });
      });
    }
    periods.push({
      countId: b.id,
      from: days[0]!,
      to: b.day,
      days: days.length,
      opening: a.qty,
      received: sum.RECEIPT,
      customerReturns: sum.CUSTOMER_RETURN,
      supplierReturns: sum.SUPPLIER_RETURN,
      shrinkage: sum.SHRINKAGE,
      closing: b.qty,
      gone,
      recordedQty,
      recordedDays: known.length,
      inferredQty: usable ? difference : 0,
      inferredDays: usable ? open.length : 0,
      difference,
      issue,
    });
  }
  return { rows, periods };
}
