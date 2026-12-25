/**
 * Benchmark on SYNTHETIC series only (see fixtures.ts). It measures how each candidate behaves on known patterns
 * and how long the engine takes. It says nothing about accuracy on real stores, which has not been measured.
 *
 *   pnpm --filter @stockai/forecast benchmark            print
 *   pnpm --filter @stockai/forecast benchmark -- --write write docs/evidence/M2-benchmark.json
 */
import { LEGACY_CURRENCY } from "@stockai/shared";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addDays, type YMD } from "./dates";
import { analyzeProduct, PARAMS, type ProductInput } from "./analyze";
import { SCENARIOS, SYNTHETIC_LABEL, syntheticSeries, type Scenario } from "./fixtures";
import { selectMethod, SELECTION } from "./select";
import { specKey } from "./methods";
import { buildSeries, type SalesRow } from "./series";

const END: YMD = "2026-12-24"; // "today" for the benchmark; history ends the day before
const DAYS = 365;
const toRows = (s: ReturnType<typeof syntheticSeries>): SalesRow[] =>
  s.map((d) => ({ date: d.date, qty: d.y, source: "MANUAL", stockoutFlag: d.stockout, version: 1, provenance: "synthetic" }));

function run() {
  const report: Record<string, unknown> = {
    label: SYNTHETIC_LABEL,
    algorithmVersion: PARAMS.algorithmVersion,
    days: DAYS,
    selectionParams: SELECTION,
    note: "accuracy on synthetic series only; the 5% margin is a starting point, not a validated optimum",
    scenarios: {} as Record<string, unknown>,
  };
  const lastDate = addDays(END, -1);

  for (const sc of SCENARIOS as Scenario[]) {
    const series = syntheticSeries(sc, DAYS, END, 11);
    const { days, quality } = buildSeries(toRows(series), addDays(END, -DAYS), lastDate);
    const obs = days.filter((d) => d.status === "RECORDED").map((d) => ({ date: d.date, y: d.qty! }));
    const t0 = performance.now();
    const sel = selectMethod({ obs, lastDate, coverage: quality.coverage, stockoutShare: quality.stockoutShare });
    const ms = performance.now() - t0;
    // sensitivity of the choice to the margin (absolute floor kept at its default)
    const sensitivity: Record<string, string> = {};
    for (const m of [0, 0.05, 0.1]) {
      const x = selectMethod({ obs, lastDate, coverage: quality.coverage, stockoutShare: quality.stockoutShare, params: { ...SELECTION, improvementMargin: m } });
      sensitivity[`margin_${m}`] = specKey(x.spec);
    }
    const naive = sel.candidates.find((c) => c.key === "NAIVE");
    (report.scenarios as Record<string, unknown>)[sc] = {
      observedDays: obs.length,
      stockoutDays: quality.stockoutDays,
      chosen: { key: specKey(sel.spec), confidence: sel.confidence, mae: sel.chosen?.mae ?? null },
      confidence: sel.confidence,
      naiveMae: naive?.mae ?? null,
      skillVsNaive: sel.skillVsNaive,
      candidates: sel.candidates,
      selectionMs: Math.round(ms * 10) / 10,
      equivalent: sel.equivalent,
      sensitivity,
    };
    console.log(`\n${sc}  (${SYNTHETIC_LABEL.split(" —")[0]})  observed ${obs.length} days, stockout ${quality.stockoutDays}`);
    console.log("  candidate        folds  pairs     MAE    RMSE   WAPE    bias");
    for (const c of sel.candidates) {
      const f = (x: number | null, d = 2) => (x === null ? "   —  " : x.toFixed(d).padStart(6));
      console.log(`  ${c.key.padEnd(16)} ${String(c.folds).padStart(5)} ${String(c.pairs).padStart(6)} ${f(c.mae)} ${f(c.rmse)} ${f(c.wape, 3)} ${f(c.bias, 3)}`);
    }
    console.log(`  → chosen: ${specKey(sel.spec)} (confidence ${sel.confidence}); selection took ${ms.toFixed(1)} ms`);
    console.log(`  → margin sensitivity: 0% ${sensitivity["margin_0"]}, 5% ${sensitivity["margin_0.05"]}, 10% ${sensitivity["margin_0.1"]}`);
  }

  // engine throughput: 500 products, 365 days each, full analysis (selection, backtests, replenishment)
  const products: ProductInput[] = Array.from({ length: 500 }, (_, i) => {
    const series = syntheticSeries(SCENARIOS[i % SCENARIOS.length]!, DAYS, END, 100 + i);
    return {
      productId: `p${i}`,
      name: `SYNTHETIC ${i}`,
      sku: `S${i}`,
      baseUnit: "unit",
      packSize: 1,
      estimatedDailySales: null,
      safetyStock: 0,
      leadDays: 3,
      reviewDays: 7,
      moq: null,
      onHand: 120,
      lastCountedAt: END,
      unitCostMinor: null,
      costCurrency: LEGACY_CURRENCY,
      rows: toRows(series),
      asOf: END,
      ledger: { checked: 0, mismatched: 0 },
    };
  });
  const t1 = performance.now();
  for (const p of products) analyzeProduct(p);
  const total = performance.now() - t1;
  report.throughput = { products: products.length, days: DAYS, totalMs: Math.round(total), msPerProduct: Math.round((total / products.length) * 100) / 100, host: "local machine, single thread" };
  console.log(`\nthroughput: ${products.length} synthetic products × ${DAYS} days in ${Math.round(total)} ms (${(total / products.length).toFixed(2)} ms each)`);

  if (process.argv.includes("--write")) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const out = path.resolve(here, "../../../docs/evidence/M2-benchmark.json");
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
    console.log(`\nwrote ${out}`);
  }
}

run();
