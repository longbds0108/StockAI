import { expect, test } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import * as fin from "@/lib/server/services/finance";
import { makeStore } from "./factories";

/**
 * Opt-in timing of the finance reports; all data is SYNTHETIC. Use a throwaway database: it leaves its rows behind.
 *   FINANCE_PERF=1 TEST_DATABASE_URL=postgresql://localhost:5432/stockai_finance_perf_test pnpm exec vitest run test/finance-perf.test.ts
 */
test.skipIf(process.env.FINANCE_PERF !== "1")("finance performance on SYNTHETIC data", async () => {
  const db = getDb();
  const { store, owner } = await makeStore("PERF (SYNTHETIC)");
  const access = await requireStoreAccess(owner, store.id, "store.read");
  const run = (sql: string) => db.$executeRawUnsafe(sql.replaceAll("$S", `'${store.id}'::uuid`));
  await run(`INSERT INTO products (id, store_id, sku, name, base_unit, price_vnd, updated_at) SELECT gen_random_uuid(), $S, 'P'||lpad(g::text,5,'0'), 'Product '||g, 'can', 10000+g, now() FROM generate_series(1,2000) g`);
  // 400 products sold per day for a year, each with its stock movement, cost and price
  await db.$executeRawUnsafe(`CREATE TABLE tmp_b AS SELECT g AS d, gen_random_uuid() AS batch, (CURRENT_DATE - g)::date AS day FROM generate_series(0,364) g`);
  await run(`CREATE TABLE tmp_p AS SELECT id, row_number() OVER (ORDER BY sku) AS n FROM products WHERE store_id = $S`);
  await run(`CREATE TABLE tmp_l AS SELECT gen_random_uuid() AS sale, gen_random_uuid() AS mov, b.batch, b.day, p.id AS pid, p.n, 365-b.d AS o FROM tmp_b b JOIN tmp_p p ON (p.n + b.d) % 5 = 0`);
  await run(`INSERT INTO inventory_movements (id, store_id, product_id, type, delta, balance_after, happened_at, source_type, source_id, source_line) SELECT gen_random_uuid(), $S, id, 'OPENING', 10000, 10000, now() - interval '400 days', 'MANUAL', gen_random_uuid()::text, n FROM tmp_p`);
  await run(`INSERT INTO daily_sales (id, store_id, product_id, date, qty, source, provenance) SELECT sale, $S, pid, day, 3, 'MANUAL', 'manual:'||batch FROM tmp_l`);
  await run(`INSERT INTO inventory_movements (id, store_id, product_id, type, delta, balance_after, happened_at, source_type, source_id, source_line) SELECT mov, $S, pid, 'SALE', -3, 5000, (day + interval '5 hours') AT TIME ZONE 'UTC', 'MANUAL', batch::text, n FROM tmp_l`);
  await run(`INSERT INTO inventory_cost_entries (id, store_id, product_id, seq, movement_id, basis, qty_delta, currency, value_delta, qty_after, value_after) SELECT gen_random_uuid(), $S, m.product_id, row_number() OVER (PARTITION BY m.product_id ORDER BY m.happened_at), m.id, CASE m.type::text WHEN 'SALE' THEN 'AVERAGE' ELSE 'ENTERED' END, m.delta, 'VND', m.delta * 6000::bigint, 5000, 30000000 FROM inventory_movements m WHERE m.store_id = $S`);
  await run(`INSERT INTO sale_amounts (id, store_id, product_id, sale_id, qty, currency, unit_price_minor, gross_minor, net_minor, source) SELECT gen_random_uuid(), $S, pid, sale, 3, 'VND', 10000, 30000, 30000, 'ENTERED' FROM tmp_l`);
  await run(`INSERT INTO inventory_balances (store_id, product_id, on_hand, updated_at) SELECT $S, id, 5000, now() FROM tmp_p`);
  await run(`INSERT INTO inventory_costs (store_id, product_id, seq, qty, value_minor, currency) SELECT $S, product_id, max(seq), 5000, 30000000, 'VND' FROM inventory_cost_entries WHERE store_id = $S GROUP BY product_id`);
  await db.$executeRawUnsafe("ANALYZE");
  const size = await db.$queryRawUnsafe<{ n: number }[]>("SELECT count(*)::int AS n FROM daily_sales");
  const out: Record<string, string> = { sales: String(size[0]!.n) };
  const time = async (name: string, f: () => Promise<unknown>) => {
    const ms: number[] = [];
    for (let i = 0; i < 7; i++) { const t = performance.now(); await f(); ms.push(performance.now() - t); }
    ms.sort((a, b) => a - b);
    out[name] = `median ${ms[3]!.toFixed(0)} ms, max ${ms[6]!.toFixed(0)} ms`;
  };
  const p = (q: object) => fin.resolvePeriod(q, "Asia/Ho_Chi_Minh");
  const y = p({ period: "30d" });
  const from = new Date(Date.parse(y.to) - 364 * 86_400_000).toISOString().slice(0, 10);
  await time("revenue 30 days", () => fin.revenueSummary(access, y));
  await time("revenue 365 days", () => fin.revenueSummary(access, p({ from, to: y.to })));
  await time("inventory value", () => fin.inventoryValuation(access));
  await time("purchases 30 days", () => fin.purchasesSummary(access, y));
  await time("missing 30 days", () => fin.missingAmounts(access, y));
  const r = await fin.revenueSummary(access, y);
  expect(r.totals[0]).toMatchObject({ revenueMinor: String(400 * 30 * 30000), cogsMinor: String(400 * 30 * 18000) });
  process.stdout.write(`${JSON.stringify(out, null, 1)}\n`);
}, 200_000);
