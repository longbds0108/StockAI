import { describe, expect, it } from "vitest";
import { analyzeProduct, type ProductInput } from "./analyze";
import { addDays, dayRange } from "./dates";
import { inferSales, type GoodsMovement, type StockAnchor, type StockHistory } from "./infer";
import { buildSeries, observations, type SalesRow } from "./series";

const TZ = "Asia/Ho_Chi_Minh";
/** local Vietnam time */
const at = (day: string, time = "20:00") => new Date(`${day}T${time}:00+07:00`);
const count = (id: string, day: string, qty: number, time = "20:00"): StockAnchor => ({ id, qty, recordedAt: at(day, time), at: at(day, time) });
const goods = (type: GoodsMovement["type"], day: string, delta: number, time = "10:00", recorded = at(day, time)): GoodsMovement => ({ type, delta, at: at(day, time), recordedAt: recorded });
const sale = (date: string, qty: number, extra: Partial<SalesRow> = {}): SalesRow => ({ date, qty, source: "MANUAL", stockoutFlag: false, version: 1, provenance: "manual:test", ...extra });
const hist = (anchors: StockAnchor[], moves: GoodsMovement[] = []): StockHistory => ({ timezone: TZ, anchors, goods: moves });
const run = (h: StockHistory, rows: SalesRow[] = [], usual: number | null = null) => inferSales({ history: h, rows, usual });

describe("sales inferred from two stock counts", () => {
  it("golden case: opening 100 + received 50 + returned 2 − sent back 5 − shrinkage 3 − closing 74 = 70 over 7 days", () => {
    const r = run(
      hist(
        [count("a", "2026-12-10", 100), count("b", "2026-12-17", 74)],
        [goods("RECEIPT", "2026-12-12", 50), goods("CUSTOMER_RETURN", "2026-12-13", 2), goods("SUPPLIER_RETURN", "2026-12-14", -5), goods("SHRINKAGE", "2026-12-15", -3)],
      ),
    );
    expect(r.periods).toEqual([
      expect.objectContaining({ countId: "b", from: "2026-12-11", to: "2026-12-17", days: 7, opening: 100, received: 50, customerReturns: 2, supplierReturns: 5, shrinkage: 3, closing: 74, gone: 70, inferredQty: 70, inferredDays: 7, issue: null }),
    ]);
    expect(r.rows.map((x) => x.qty)).toEqual([10, 10, 10, 10, 10, 10, 10]);
    expect(r.rows.every((x) => x.source === "INFERRED" && x.provenance === "count:b")).toBe(true);
  });

  it("whole units only, and the days add up to the difference", () => {
    const r = run(hist([count("a", "2026-12-10", 100), count("b", "2026-12-17", 90)]));
    expect(r.rows.every((x) => Number.isInteger(x.qty))).toBe(true);
    expect(r.rows.reduce((s, x) => s + x.qty, 0)).toBe(10);
  });

  it("recorded sales are taken off and their days are left alone; two sources for a day count once", () => {
    const rows = [sale("2026-12-11", 12), sale("2026-12-11", 12, { source: "CSV" }), sale("2026-12-12", 8, { source: "POS" })];
    const r = run(hist([count("a", "2026-12-10", 100), count("b", "2026-12-14", 60)]), rows);
    expect(r.periods[0]).toMatchObject({ gone: 40, recordedQty: 20, recordedDays: 2, inferredQty: 20, inferredDays: 2 });
    expect(r.rows.map((x) => [x.date, x.qty])).toEqual([["2026-12-13", 10], ["2026-12-14", 10]]);
  });

  it("a negative result is reported and nothing is inferred", () => {
    const more = run(hist([count("a", "2026-12-10", 10), count("b", "2026-12-14", 25)]));
    expect(more).toMatchObject({ rows: [], periods: [{ issue: "NEGATIVE", difference: -15, inferredQty: 0 }] });
    const oversold = run(hist([count("a", "2026-12-10", 50), count("b", "2026-12-12", 45)]), [sale("2026-12-11", 9)]);
    expect(oversold).toMatchObject({ rows: [], periods: [{ issue: "NEGATIVE", difference: -4 }] });
  });

  it("goods missing although every day has recorded sales are not called sales", () => {
    const rows = dayRange("2026-12-11", "2026-12-13").map((d) => sale(d, 5));
    const r = run(hist([count("a", "2026-12-10", 50), count("b", "2026-12-13", 30)]), rows);
    expect(r).toMatchObject({ rows: [], periods: [{ issue: "UNEXPLAINED", difference: 5, inferredQty: 0 }] });
    const exact = run(hist([count("a", "2026-12-10", 50), count("b", "2026-12-13", 35)]), rows);
    expect(exact).toMatchObject({ rows: [], periods: [{ issue: null, difference: 0 }] });
  });

  it("sold out, too long and implausible periods give no figure", () => {
    expect(run(hist([count("a", "2026-12-10", 30), count("b", "2026-12-14", 0)]))).toMatchObject({ rows: [], periods: [{ issue: "SOLD_OUT" }] });
    expect(run(hist([count("a", "2026-11-01", 90), count("b", "2026-12-14", 10)]))).toMatchObject({ rows: [], periods: [{ issue: "TOO_LONG" }] });
    const big = hist([count("a", "2026-12-10", 1000), count("b", "2026-12-14", 100)]);
    expect(run(big, [], 10)).toMatchObject({ rows: [], periods: [{ issue: "IMPLAUSIBLE" }] });
    expect(run(big, [], 100).periods[0]!.issue).toBeNull();
  });

  it("a receipt typed after the count but dated before it is unclear, not a sale or a loss", () => {
    const late = goods("RECEIPT", "2026-12-12", 40, "10:00", at("2026-12-14", "21:00"));
    expect(run(hist([count("a", "2026-12-10", 50), count("b", "2026-12-14", 60)], [late]))).toMatchObject({ rows: [], periods: [{ issue: "UNCLEAR_ORDER" }] });
  });

  it("a second count shortly after replaces the first; a morning count closes the day before", () => {
    const r = run(hist([count("a", "2026-12-10", 100), count("wrong", "2026-12-14", 10), count("right", "2026-12-14", 60, "21:00")]));
    expect(r.periods).toHaveLength(1);
    expect(r.periods[0]).toMatchObject({ countId: "right", gone: 40 });
    const morning = run(hist([count("a", "2026-12-10", 100, "07:00"), count("b", "2026-12-12", 80, "07:00")]));
    expect(morning.periods[0]).toMatchObject({ from: "2026-12-10", to: "2026-12-11", days: 2 });
  });

  it("one count alone says nothing", () => {
    expect(run(hist([count("a", "2026-12-10", 100)]))).toEqual({ rows: [], periods: [] });
  });

  it("never makes a negative or fractional day, and never more than what is gone (many cases)", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let i = 0; i < 500; i++) {
      const len = 1 + rnd(20);
      const end = addDays("2026-11-01", len);
      const rows = dayRange("2026-11-02", end).filter(() => rnd(3) === 0).map((d) => sale(d, rnd(12)));
      const r = run(hist([count("a", "2026-11-01", rnd(300)), count("b", end, rnd(200))], [goods("RECEIPT", addDays("2026-11-01", 1), rnd(60))]), rows);
      const p = r.periods[0]!;
      const total = r.rows.reduce((s, x) => s + x.qty, 0);
      expect(r.rows.every((x) => Number.isInteger(x.qty) && x.qty >= 0)).toBe(true);
      expect(total).toBe(p.inferredQty);
      if (r.rows.length > 0) expect(total + p.recordedQty).toBe(p.gone);
      expect(r.rows.some((x) => rows.some((s) => s.date === x.date))).toBe(false);
    }
  });
});

const ASOF = "2026-12-24";
function product(over: Partial<ProductInput>): ProductInput {
  return {
    productId: "p1", name: "Coca", sku: "C1", baseUnit: "lon", packSize: 1, estimatedDailySales: null, safetyStock: 0, leadDays: 3, reviewDays: 7, moq: null,
    onHand: 100, lastCountedAt: ASOF, unitCostMinor: null, costCurrency: "VND", asOf: ASOF, ledger: { checked: 0, mismatched: 0 }, rows: [], ...over,
  };
}
/** 14 days, 10 a day */
const twoWeeks = hist([count("a", "2026-12-09", 240), count("b", "2026-12-23", 100)]);

describe("the forecast knows which sales are inferred", () => {
  it("no recorded sales and no estimate: a low-confidence forecast, with no backtest and no range", () => {
    const r = analyzeProduct(product({ stockHistory: twoWeeks }));
    expect(r).toMatchObject({ outcome: "FORECAST", method: "INFERRED_MEAN", confidence: "LOW", dailyMean: 10, backtest: null });
    expect(r.forecast.dailyLow).toBeNull();
    expect(r.quality.series).toMatchObject({ recordedDays: 0, inferredDays: 14 });
    expect(r.quality.inferred).toHaveLength(1);
    expect(r.explanation.reasons[0]).toContain("không phải số bán đã ghi");
  });

  it("cold start stays with the owner's estimate until the counts cover seven days", () => {
    const four = hist([count("a", "2026-12-19", 140), count("b", "2026-12-23", 100)]);
    expect(analyzeProduct(product({ estimatedDailySales: 6, stockHistory: four }))).toMatchObject({ outcome: "COLD_START", method: "USER_ESTIMATE", dailyMean: 6 });
    expect(analyzeProduct(product({ estimatedDailySales: 6, stockHistory: twoWeeks }))).toMatchObject({ outcome: "FORECAST", method: "INFERRED_MEAN", dailyMean: 10 });
  });

  it("enough recorded days: inferred days change neither the method nor the level", () => {
    const rows = dayRange("2026-12-01", "2026-12-23").filter((d) => d !== "2026-12-15" && d !== "2026-12-16").map((d) => sale(d, 5));
    const plain = analyzeProduct(product({ rows }));
    const withCounts = analyzeProduct(product({ rows, stockHistory: hist([count("a", "2026-12-13", 200), count("b", "2026-12-17", 176)]) }));
    expect(withCounts.quality.series.inferredDays).toBe(2);
    expect({ m: withCounts.method, d: withCounts.dailyMean, b: withCounts.backtest, c: withCounts.confidence }).toEqual({ m: plain.method, d: plain.dailyMean, b: plain.backtest, c: plain.confidence });
  });

  it("an inferred day is not an observation, and a recorded figure for the day always wins", () => {
    const inferred = sale("2026-12-20", 9, { source: "INFERRED" });
    expect(observations(buildSeries([inferred], "2026-12-20", "2026-12-20").days)).toEqual([]);
    const { days } = buildSeries([inferred, sale("2026-12-20", 0)], "2026-12-20", "2026-12-20");
    expect(days[0]).toMatchObject({ status: "RECORDED", qty: 0 });
  });

  it("impossible and unexplained counts are named as data problems", () => {
    const neg = analyzeProduct(product({ estimatedDailySales: 4, stockHistory: hist([count("a", "2026-12-10", 10), count("b", "2026-12-20", 40)]) }));
    expect(neg.outcome).toBe("COLD_START");
    expect(neg.quality.anomalies.map((a) => a.code)).toContain("COUNT_NEGATIVE");
    const rows = dayRange("2026-12-11", "2026-12-20").map((d) => sale(d, 5));
    const loss = analyzeProduct(product({ rows, stockHistory: hist([count("a", "2026-12-10", 100), count("b", "2026-12-20", 40)]) }));
    expect(loss.quality.anomalies.map((a) => a.code)).toContain("COUNT_LOSS");
  });
});
