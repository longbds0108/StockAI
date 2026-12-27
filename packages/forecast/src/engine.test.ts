import { describe, expect, it } from "vitest";
import { addDays, dayRange, diffDays, weekday } from "./dates";
import { analyzeProduct, type ProductInput } from "./analyze";
import { backtest, metrics, type Pair } from "./backtest";
import { crostonRate, forecastDaily, seasonalEligible, specKey, type Obs } from "./methods";
import { demandPattern } from "./pattern";
import { assessQuality } from "./quality";
import { noStockReplenishment, replenishment, type ReplenishInput } from "./replenish";
import { chooseMethod, isEligible, selectMethod, SELECTION, type SelectionParams } from "./select";
import { buildSeries, observations, type SalesRow } from "./series";

const ASOF = "2026-12-24";
const row = (date: string, qty: number, extra: Partial<SalesRow> = {}): SalesRow => ({
  date,
  qty,
  source: "MANUAL",
  stockoutFlag: false,
  version: 1,
  provenance: "manual:test",
  ...extra,
});

/** n consecutive days ending the day before `ASOF`, values from `f(i)` */
function history(n: number, f: (i: number) => number): SalesRow[] {
  const start = addDays(ASOF, -n);
  return Array.from({ length: n }, (_, i) => row(addDays(start, i), f(i)));
}

function input(over: Partial<ProductInput> & { rows: SalesRow[] }): ProductInput {
  return {
    productId: "p1",
    name: "Coca",
    sku: "C1",
    baseUnit: "lon",
    packSize: 1,
    estimatedDailySales: null,
    safetyStock: 0,
    leadDays: 3,
    reviewDays: 7,
    moq: null,
    onHand: 100,
    lastCountedAt: ASOF,
    unitCostMinor: null,
    costCurrency: "VND",
    asOf: ASOF,
    ledger: { checked: 0, mismatched: 0 },
    ...over,
  };
}

describe("dates", () => {
  it("adds and diffs across month and year ends in UTC", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(diffDays("2026-12-20", "2026-12-24")).toBe(4);
    expect(dayRange("2026-12-24", "2026-12-23")).toEqual([]);
    expect(weekday("2026-12-24")).toBe(4); // Thursday
  });
});

describe("series: missing is not zero, duplicates are not double counted", () => {
  it("a day with no row is MISSING; a recorded 0 is a real zero; stockout is censored", () => {
    const rows = [row("2026-12-01", 5), row("2026-12-02", 0), row("2026-12-03", 0, { stockoutFlag: true })];
    const { days, quality } = buildSeries(rows, "2026-12-01", "2026-12-06");
    expect(days.map((d) => d.status)).toEqual(["RECORDED", "RECORDED", "STOCKOUT", "MISSING", "MISSING", "MISSING"]);
    expect(quality.recordedDays).toBe(2);
    expect(quality.zeroDays).toBe(1);
    expect(quality.stockoutDays).toBe(1);
    expect(quality.missingDays).toBe(3);
    expect(observations(days).map((o) => o.y)).toEqual([5, 0]); // stockout day is not an observation
  });

  it("the highest source wins for one day, then the newest version; the rest are duplicates or conflicts", () => {
    const rows = [
      row("2026-12-01", 4, { source: "CSV", version: 2 }),
      row("2026-12-01", 7, { source: "MANUAL" }),
      row("2026-12-01", 7, { source: "MANUAL", version: 1 }),
      row("2026-12-02", 3, { source: "CSV", version: 1 }),
      row("2026-12-02", 5, { source: "CSV", version: 2 }),
    ];
    const { days, quality } = buildSeries(rows, "2026-12-01", "2026-12-02");
    expect(days[0]!).toMatchObject({ qty: 7, source: "MANUAL" });
    expect(days[1]!).toMatchObject({ qty: 5, source: "CSV" });
    expect(quality.duplicates).toBe(3);
    expect(quality.conflicts).toBe(2); // 4 vs 7 and 3 vs 5 differ; the equal duplicate is not a conflict
    expect(quality.bySource.MANUAL).toBe(1);
  });

  it("coverage counts days from the first record, not from the start of the lookback", () => {
    const rows = history(10, () => 2);
    const { quality } = buildSeries(rows, addDays(ASOF, -60), addDays(ASOF, -1));
    expect(quality.firstRecordedDate).toBe(addDays(ASOF, -10));
    expect(quality.windowDays).toBe(10);
    expect(quality.coverage).toBe(1);
  });
});

describe("methods: hand-checked values", () => {
  const obs: Obs[] = [1, 2, 3, 4, 5].map((y, i) => ({ date: addDays("2026-12-01", i), y }));
  const dates = ["2026-12-06"];

  it("naive, SMA and WMA", () => {
    expect(forecastDaily({ id: "NAIVE" }, obs, dates)).toEqual([5]);
    expect(forecastDaily({ id: "SMA", window: 3 }, obs, dates)![0]).toBeCloseTo(4); // (3+4+5)/3
    // weights 1,2,3 on 3,4,5: (3·1 + 4·2 + 5·3) / 6 = 26/6
    expect(forecastDaily({ id: "WMA", window: 3 }, obs, dates)![0]).toBeCloseTo(26 / 6);
  });

  it("SES with alpha 0.5: level 1 → 1.5 → 2.25 → 3.125 → 4.0625", () => {
    expect(forecastDaily({ id: "SES", alpha: 0.5 }, obs, dates)![0]).toBeCloseTo(4.0625);
  });

  it("Croston: z=4 p=3 then z=4.2 p=2.9 (alpha 0.1), rate z/p", () => {
    expect(crostonRate([0, 0, 4, 0, 6], 0.1)).toBeCloseTo(4.2 / 2.9);
    expect(crostonRate([0, 0, 0], 0.1)).toBe(0);
    const sba = forecastDaily({ id: "SBA", alpha: 0.1 }, [{ date: "2026-12-01", y: 0 }, { date: "2026-12-02", y: 4 }], dates)!;
    expect(sba[0]).toBeCloseTo((4 / 2) * 0.95);
  });

  it("seasonal method needs 8 weeks and 4 observations per weekday; then it reflects weekday shape", () => {
    const start = "2026-09-01";
    const weeks: Obs[] = Array.from({ length: 56 }, (_, i) => ({ date: addDays(start, i), y: weekday(addDays(start, i)) === 6 ? 20 : 4 }));
    expect(seasonalEligible(weeks)).toBe(true);
    expect(seasonalEligible(weeks.slice(0, 40))).toBe(false);
    const firstAfter = addDays(start, 56);
    const sat = addDays(firstAfter, (6 - weekday(firstAfter) + 7) % 7); // the first Saturday after the history
    const f = forecastDaily({ id: "SEASONAL_SMA", window: 28 }, weeks, [sat, addDays(sat, 1)])!;
    expect(f[0]!).toBeGreaterThan(f[1]!);
    expect(forecastDaily({ id: "SEASONAL_SMA", window: 28 }, weeks.slice(0, 40), [sat])).toBeNull();
  });
});

describe("backtest", () => {
  it("MAE, RMSE, WAPE and bias from known pairs", () => {
    const pairs: Pair[] = [
      { origin: "x", date: "d1", actual: 10, forecast: 12 },
      { origin: "x", date: "d2", actual: 4, forecast: 2 },
    ];
    const m = metrics(pairs);
    expect(m.mae).toBeCloseTo(2);
    expect(m.rmse).toBeCloseTo(2);
    expect(m.wape).toBeCloseTo(4 / 14);
    expect(m.bias).toBeCloseTo(0); // +2 and −2 cancel
  });

  it("WAPE and bias are null when total actual demand is zero", () => {
    expect(metrics([{ origin: "x", date: "d", actual: 0, forecast: 1 }])).toMatchObject({ wape: null, bias: null, mae: 1 });
  });

  it("no leakage: forecasts for origins before a date do not change when later values change", () => {
    const rows = history(90, (i) => 10 + (i % 7));
    const obs = observations(buildSeries(rows, addDays(ASOF, -90), addDays(ASOF, -1)).days);
    const before = backtest({ id: "SMA", window: 7 }, obs, { lastDate: addDays(ASOF, -1) });
    const cut = addDays(ASOF, -40);
    const tampered = obs.map((o) => (o.date >= cut ? { ...o, y: o.y * 1000 } : o));
    const after = backtest({ id: "SMA", window: 7 }, tampered, { lastDate: addDays(ASOF, -1) });
    const early = (r: typeof before) => r.pairs.filter((p) => p.origin < cut).map((p) => [p.date, p.forecast]);
    expect(early(after)).toEqual(early(before));
    expect(early(before).length).toBeGreaterThan(0);
  });

  it("days without a record are skipped, never scored as zero", () => {
    const obs: Obs[] = history(40, () => 5).filter((r) => diffDays(r.date, ASOF) % 2 === 0).map((r) => ({ date: r.date, y: r.qty }));
    const r = backtest({ id: "NAIVE" }, obs, { lastDate: addDays(ASOF, -1) });
    expect(r.pairs.length).toBeGreaterThan(0);
    expect(r.pairs.every((p) => p.actual === 5)).toBe(true);
    expect(r.mae).toBe(0);
  });
});

describe("pattern", () => {
  it("intermittent when ADI > 1.32; erratic when CV² ≥ 0.49", () => {
    const sparse = demandPattern([0, 0, 0, 5, 0, 0, 1, 0, 0, 0]);
    expect(sparse.intermittent).toBe(true);
    expect(sparse.adi).toBe(5); // 10 recorded days, 2 sales days
    expect(sparse.salesDays).toBe(2);
    const steady = demandPattern([4, 5, 4, 5, 4, 5]);
    expect(steady.intermittent).toBe(false);
    expect(steady.erratic).toBe(false);
    expect(demandPattern([0, 0]).label).toBe("Không có ngày bán");
  });
});

describe("select: a chosen method is never worse than naive on its own backtest", () => {
  it("under 14 recorded days: short moving average, LOW, no backtest claim", () => {
    const obs = history(9, (i) => i + 1).map((r) => ({ date: r.date, y: r.qty }));
    const s = selectMethod({ obs, lastDate: addDays(ASOF, -1), coverage: 1, stockoutShare: 0 });
    expect(s.confidence).toBe("LOW");
    expect(s.chosen).toBeNull();
    expect(s.spec).toEqual({ id: "SMA", window: 7 });
  });

  it("60 noisy days: chosen MAE ≤ naive MAE, and intervals only when there are enough pairs", () => {
    const obs = history(60, (i) => 10 + ((i * 37) % 11) - 5).map((r) => ({ date: r.date, y: Math.max(0, r.qty) }));
    const s = selectMethod({ obs, lastDate: addDays(ASOF, -1), coverage: 1, stockoutShare: 0 });
    expect(s.chosen).not.toBeNull();
    expect(s.naiveMae).not.toBeNull();
    expect(s.chosen!.mae!).toBeLessThanOrEqual(s.naiveMae! + 1e-9);
    expect(s.residualQuantiles).not.toBeNull();
    expect(s.residualQuantiles!.q10).toBeLessThanOrEqual(s.residualQuantiles!.q90);
  });

  it("sparse, intermittent demand offers Croston and SBA as candidates", () => {
    const obs = history(90, (i) => (i % 9 === 0 ? 6 : 0)).map((r) => ({ date: r.date, y: r.qty }));
    const s = selectMethod({ obs, lastDate: addDays(ASOF, -1), coverage: 1, stockoutShare: 0 });
    expect(s.candidates.map((c) => c.key)).toEqual(expect.arrayContaining(["CROSTON0.1", "SBA0.1"]));
  });

  it("all zeros for 30 days: forecast is 0, nothing crashes", () => {
    const obs = history(30, () => 0).map((r) => ({ date: r.date, y: 0 }));
    const s = selectMethod({ obs, lastDate: addDays(ASOF, -1), coverage: 1, stockoutShare: 0 });
    expect(forecastDaily(s.spec, obs, [ASOF])).toEqual([0]);
  });
});

describe("quality", () => {
  const build = (rows: SalesRow[]) => buildSeries(rows, addDays(ASOF, -60), addDays(ASOF, -1));

  it("flags a level shift up and down", () => {
    const up = build([
      ...Array.from({ length: 28 }, (_, i) => row(addDays(ASOF, -42 + i), 4)),
      ...Array.from({ length: 14 }, (_, i) => row(addDays(ASOF, -14 + i), 10)),
    ]);
    const q = assessQuality({ days: up.days, series: up.quality, onHand: 50, lastCountedAt: ASOF, asOf: ASOF, ledger: { checked: 0, mismatched: 0 } });
    expect(q.anomalies.map((a) => a.code)).toContain("SPIKE_UP");
  });

  it("zero streak only matters while stock is on the shelf", () => {
    const s = build(history(10, () => 0));
    const withStock = assessQuality({ days: s.days, series: s.quality, onHand: 5, lastCountedAt: ASOF, asOf: ASOF, ledger: { checked: 0, mismatched: 0 } });
    const noStock = assessQuality({ days: s.days, series: s.quality, onHand: 0, lastCountedAt: ASOF, asOf: ASOF, ledger: { checked: 0, mismatched: 0 } });
    expect(withStock.anomalies.map((a) => a.code)).toContain("ZERO_STREAK");
    expect(noStock.anomalies.map((a) => a.code)).not.toContain("ZERO_STREAK");
  });

  it("source conflicts, ledger mismatches and stale counts are reported; score drops with anomalies", () => {
    const s = build([...history(20, () => 3), row(addDays(ASOF, -5), 9, { source: "CSV", version: 1 })]);
    const q = assessQuality({ days: s.days, series: s.quality, onHand: 5, lastCountedAt: addDays(ASOF, -30), asOf: ASOF, ledger: { checked: 3, mismatched: 1 } });
    const codes = q.anomalies.map((a) => a.code);
    expect(codes).toEqual(expect.arrayContaining(["SOURCE_CONFLICT", "LEDGER_MISMATCH", "STALE_COUNT"]));
    expect(q.staleCount).toBe(true);
    const clean = assessQuality({ days: s.days, series: { ...s.quality, conflicts: 0 }, onHand: 5, lastCountedAt: ASOF, asOf: ASOF, ledger: { checked: 0, mismatched: 0 } });
    expect(clean.score).toBeGreaterThan(q.score);
  });

  it("the score is 30% complete, 25% source, 25% counts, 20% recent (specification 5.3)", () => {
    const s = build(history(60, () => 3));
    const full = { days: s.days, series: s.quality, onHand: 5, lastCountedAt: ASOF, asOf: ASOF, ledger: { checked: 0, mismatched: 0 } };
    // every day typed by hand and counted today; with a single count nothing could be compared yet, so that part is a half
    expect(assessQuality(full)).toMatchObject({ components: { completeness: 1, source: 1, reconciliation: 0.5, recency: 1 }, score: 88 });
    // never counted: both count parts are 0
    expect(assessQuality({ ...full, lastCountedAt: null }).score).toBe(55);
    // a fast product counted 3 days ago is out of date when the limit is 2 days
    expect(assessQuality({ ...full, lastCountedAt: addDays(ASOF, -3) }).staleCount).toBe(false);
    expect(assessQuality({ ...full, lastCountedAt: addDays(ASOF, -3), staleCountDays: 2 })).toMatchObject({ staleCount: true });
  });
});

describe("replenishment formulas (hand-checked)", () => {
  const base: ReplenishInput = {
    asOf: ASOF,
    onHand: 20,
    mu: 10,
    sigma: null,
    leadDays: 3,
    reviewDays: 7,
    userSafetyStock: 5,
    moq: null,
    packSize: 1,
    unitCostMinor: null,
    lastCountedAt: ASOF,
    recent60: { observedDays: 40, qty: 300 },
  };

  it("ROP = μL + SS, S = μ(L+R) + SS, Q = S − on hand", () => {
    const r = replenishment(base);
    expect(r.safetyStock).toBe(5);
    expect(r.reorderPoint).toBe(35); // 30 + 5
    expect(r.orderUpTo).toBe(105); // 100 + 5
    expect(r.reorderQty).toBe(85);
    expect(r.orderRecommended).toBe(true);
    expect(r.risk).toBe("HIGH"); // 20 units / 10 per day = 2 days < 3 days of lead time
  });

  it("M3: confirmed inbound stock counts in the position, so it lowers the reorder quantity and can cancel the order", () => {
    // position = on hand + on order; ROP 35, order-up-to 105
    const some = replenishment({ ...base, onOrder: 10 }); // position 30 ≤ 35 → still order, Q = 105 − 30 = 75
    expect(some.position).toBe(30);
    expect(some.onOrder).toBe(10);
    expect(some.orderRecommended).toBe(true);
    expect(some.reorderQty).toBe(75);
    const enough = replenishment({ ...base, onOrder: 30 }); // position 50 > 35 → no new order
    expect(enough.position).toBe(50);
    expect(enough.orderRecommended).toBe(false);
  });

  it("M3: open-order data present (even 0) clears the NO_OPEN_ORDER_DATA flag; missing data keeps it", () => {
    expect(replenishment(base).flags).toContain("NO_OPEN_ORDER_DATA");
    expect(replenishment({ ...base, onOrder: 0 }).flags).not.toContain("NO_OPEN_ORDER_DATA");
    expect(replenishment({ ...base, onOrder: null }).flags).toContain("NO_OPEN_ORDER_DATA");
  });

  it("minimum and maximum stock: the higher point starts the order, the lower ceiling limits it", () => {
    // base: reorder point 35, order up to 105, 20 on hand
    const min = replenishment({ ...base, onHand: 50, minQty: 60 }); // 50 > 35, but not above the owner's 60
    expect(min).toMatchObject({ reorderPoint: 60, orderUpTo: 105, reorderQty: 55, orderRecommended: true });
    expect(min.flags).toContain("MIN_STOCK");
    const lower = replenishment({ ...base, minQty: 10 }); // the calculated point is safer
    expect(lower.reorderPoint).toBe(35);
    expect(lower.flags).not.toContain("MIN_STOCK");
    const max = replenishment({ ...base, maxQty: 80 });
    expect(max).toMatchObject({ orderUpTo: 80, reorderQty: 60 });
    expect(max.flags).toContain("MAX_STOCK");
    expect(max.flags).not.toContain("ABOVE_MAX");
    // a minimum order that does not fit under the maximum is shown, never cut
    const above = replenishment({ ...base, maxQty: 80, moq: 100 });
    expect(above.reorderQty).toBe(100);
    expect(above.flags).toContain("ABOVE_MAX");
    expect(replenishment({ ...base, onHand: 90, maxQty: 80 }).risk).toBe("OVERSTOCK");
    // no sales figure yet: the owner's numbers alone decide
    expect(replenishment({ ...base, onHand: 5, mu: null, minQty: 10, maxQty: 40 })).toMatchObject({ reorderPoint: 10, reorderQty: 35, risk: "MEDIUM" });
  });

  it("MOQ is applied before pack rounding: 85 → MOQ 100 → pack 24 → 120", () => {
    const r = replenishment({ ...base, moq: 100, packSize: 24 });
    expect(r.reorderQty).toBe(120);
  });

  it("safety stock from sigma: ceil(z·σ·√(L+R)), and the owner minimum wins when higher", () => {
    const r = replenishment({ ...base, sigma: 2, userSafetyStock: 0 });
    expect(r.safetyStockCalc).toBe(Math.ceil(1.645 * 2 * Math.sqrt(10)));
    const hi = replenishment({ ...base, sigma: 0.1, userSafetyStock: 50 });
    expect(hi.safetyStock).toBe(50);
  });

  it("days of supply and stockout date", () => {
    const r = replenishment({ ...base, onHand: 25, mu: 4, leadDays: 1 });
    expect(r.daysOfSupply).toBe(6.25);
    expect(r.stockoutDate).toBe(addDays(ASOF, 6));
  });

  it("risk classes: STOCKOUT, DEAD_STOCK, NO_DATA, OVERSTOCK, OK", () => {
    expect(replenishment({ ...base, onHand: 0 }).risk).toBe("STOCKOUT");
    expect(replenishment({ ...base, onHand: 10, mu: 0, recent60: { observedDays: 40, qty: 0 } }).risk).toBe("DEAD_STOCK");
    expect(replenishment({ ...base, mu: null }).risk).toBe("NO_DATA");
    expect(replenishment({ ...base, onHand: 400, mu: 5, leadDays: 3 }).risk).toBe("OVERSTOCK");
    expect(replenishment({ ...base, onHand: 500, mu: 5 }).orderRecommended).toBe(false);
  });

  it("expected cost only with a known unit price; flags say what is missing", () => {
    const noCost = replenishment(base);
    expect(noCost.expectedCostMinor).toBeNull();
    expect(noCost.flags).toEqual(expect.arrayContaining(["NO_OPEN_ORDER_DATA", "NO_SIGMA", "NO_UNIT_COST"]));
    const cost = replenishment({ ...base, unitCostMinor: 1000n });
    expect(cost.expectedCostMinor).toBe(85_000n);
  });

  it("a product never counted has no stock numbers at all", () => {
    const r = noStockReplenishment(3, 7);
    expect(r.risk).toBe("NO_DATA");
    expect(r.reorderPoint).toBeNull();
    expect(r.flags).toEqual(["NO_STOCK_COUNT"]);
  });
});

describe("analyzeProduct: cases from the test plan", () => {
  it("no sales and no estimate: NEEDS_INPUT, no forecast numbers", () => {
    const r = analyzeProduct(input({ rows: [] }));
    expect(r.outcome).toBe("NEEDS_INPUT");
    expect(r.confidence).toBe("NONE");
    expect(r.dailyMean).toBeNull();
    expect(r.forecast.daily).toBeNull();
    expect(r.risk).toBe("NO_DATA");
  });

  it("no sales but an owner estimate: COLD_START with that estimate, LOW, no interval", () => {
    const r = analyzeProduct(input({ rows: [], estimatedDailySales: 4 }));
    expect(r.outcome).toBe("COLD_START");
    expect(r.method).toBe("USER_ESTIMATE");
    expect(r.confidence).toBe("LOW");
    expect(r.dailyMean).toBe(4);
    expect(r.forecast.horizons!["7"]).toEqual({ total: 28, low: null, high: null });
  });

  it("only 3 days of sales: LOW confidence, short average, no invented history", () => {
    const r = analyzeProduct(input({ rows: history(3, () => 6) }));
    expect(r.outcome).toBe("FORECAST");
    expect(r.confidence).toBe("LOW");
    expect(r.dailyMean).toBe(6);
  });

  it("missing days do not pull the average towards zero", () => {
    // 10 recorded days at 5, then 20 days with no record at all
    const rows = history(10, () => 5).map((r, i) => ({ ...r, date: addDays(ASOF, -30 + i) }));
    const r = analyzeProduct(input({ rows }));
    expect(r.dailyMean).toBeCloseTo(5, 3);
    expect(r.quality.series.missingDays).toBeGreaterThan(0);
  });

  it("stockout days are excluded from the forecast", () => {
    const rows = history(20, () => 8).map((r) => (r.date === addDays(ASOF, -2) ? row(r.date, 0, { stockoutFlag: true }) : r));
    const r = analyzeProduct(input({ rows }));
    expect(r.dailyMean).toBeCloseTo(8, 3);
    expect(r.quality.series.stockoutDays).toBe(1);
  });

  it("today's sales (not closed yet) cannot change today's forecast", () => {
    const rows = history(40, (i) => 3 + (i % 4));
    const a = analyzeProduct(input({ rows }));
    const b = analyzeProduct(input({ rows: [...rows, row(ASOF, 500)] }));
    expect(b.forecast.daily).toEqual(a.forecast.daily);
  });

  it("never counted: no stock numbers, risk NO_DATA, explanation says to count", () => {
    const r = analyzeProduct(input({ rows: history(20, () => 2), onHand: null, lastCountedAt: null }));
    expect(r.onHand).toBeNull();
    expect(r.risk).toBe("NO_DATA");
    expect(r.explanation.reasons.join(" ")).toContain("kiểm kê");
  });

  it("explanation lists the rule that produced the numbers and the data used", () => {
    const r = analyzeProduct(input({ rows: history(45, (i) => 4 + (i % 3)), unitCostMinor: 2000n }));
    expect(r.explanation.reasons.length).toBeGreaterThan(3);
    expect(r.explanation.dataUsed.some((d) => d.startsWith("Số bán đã ghi nhận"))).toBe(true);
    expect(r.explanation.dataUsed.some((d) => d.includes("Lead time"))).toBe(true);
  });
});

describe("selection rule: 5% margin, equivalence, near-zero MAE, evidence gate", () => {
  const P: SelectionParams = SELECTION;
  const c = (key: string, rank: number, mae: number) => ({ key, rank, mae });

  it("defaults are the agreed starting point: 5% margin, 2 folds, 14 compared days", () => {
    expect(SELECTION).toEqual({ minFolds: 2, minPairs: 14, improvementMargin: 0.05, absoluteTolerance: 0.01 });
  });

  it("a simpler method within 5% of the best is kept (SMA7 3.86 vs seasonal 3.78)", () => {
    const { chosen, equivalent } = chooseMethod([c("SEASONAL", 6, 3.78), c("SMA7", 1, 3.86), c("NAIVE", 0, 5.3)], P);
    expect(chosen.key).toBe("SMA7");
    expect(equivalent.map((e) => e.key).sort()).toEqual(["SEASONAL", "SMA7"]);
  });

  it("a complex method that beats the simpler one by more than 5% is chosen (3.50 vs 3.86)", () => {
    const { chosen } = chooseMethod([c("SEASONAL", 6, 3.5), c("SMA7", 1, 3.86)], P);
    expect(chosen.key).toBe("SEASONAL");
  });

  it("at exactly the margin the simpler method is still equivalent (100 vs 105)", () => {
    expect(chooseMethod([c("SEASONAL", 6, 100), c("SMA7", 1, 105)], P).chosen.key).toBe("SMA7");
    expect(chooseMethod([c("SEASONAL", 6, 100), c("SMA7", 1, 105.5)], P).chosen.key).toBe("SEASONAL");
  });

  it("near-zero MAE: differences under the absolute floor are equivalent, the simplest wins", () => {
    expect(chooseMethod([c("SMA7", 1, 0.001), c("NAIVE", 0, 0.0095)], P).chosen.key).toBe("NAIVE");
  });

  it("best MAE exactly 0: a simple method with MAE 0.5 is NOT equivalent", () => {
    expect(chooseMethod([c("SEASONAL", 6, 0), c("NAIVE", 0, 0.5)], P).chosen.key).toBe("SEASONAL");
  });

  it("all candidates at MAE 0: the simplest is chosen, no division by zero", () => {
    const r = chooseMethod([c("SEASONAL", 6, 0), c("NAIVE", 0, 0), c("SMA7", 1, 0)], P);
    expect(r.chosen.key).toBe("NAIVE");
    expect(Number.isFinite(r.chosen.mae)).toBe(true);
  });

  it("margin is configurable: 0 with no absolute floor picks the strict best", () => {
    const strict: SelectionParams = { ...P, improvementMargin: 0, absoluteTolerance: 0 };
    expect(chooseMethod([c("SEASONAL", 6, 3.78), c("SMA7", 1, 3.86)], strict).chosen.key).toBe("SEASONAL");
  });

  it("margin is configurable: 10% keeps a 9% worse simple method", () => {
    const wide: SelectionParams = { ...P, improvementMargin: 0.1 };
    expect(chooseMethod([c("SEASONAL", 6, 100), c("SMA7", 1, 109)], wide).chosen.key).toBe("SMA7");
  });

  it("evidence gate: too few folds, too few compared days, or no MAE means not eligible", () => {
    expect(isEligible({ folds: 1, pairs: 30, mae: 1 }, P)).toBe(false);
    expect(isEligible({ folds: 3, pairs: 13, mae: 1 }, P)).toBe(false);
    expect(isEligible({ folds: 5, pairs: 40, mae: null }, P)).toBe(false);
    expect(isEligible({ folds: 2, pairs: 14, mae: 1 }, P)).toBe(true);
  });

  it("selectMethod exposes the equivalence set and marks ineligible candidates", () => {
    const obs = history(60, (i) => 10 + ((i * 37) % 11) - 5).map((r) => ({ date: r.date, y: Math.max(0, r.qty) }));
    const s = selectMethod({ obs, lastDate: addDays(ASOF, -1), coverage: 1, stockoutShare: 0 });
    expect(s.equivalent).toContain(specKey(s.spec));
    expect(s.candidates.every((x) => x.eligible === (x.folds >= 2 && x.pairs >= 14 && x.mae !== null))).toBe(true);
  });
});

