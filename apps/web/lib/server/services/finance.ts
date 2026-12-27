import { averageCost, marginBps, saleAmount } from "@stockai/domain";
import { isUniqueViolation, Prisma } from "@stockai/db";
import { latestDoneRun } from "@stockai/forecast/db";
import { DEFAULT_CURRENCY, AppError, type MissingPricesInput, type SaleAmountInput } from "@stockai/shared";
import { getDb } from "../db";
import { hasPermission, isUuid, type StoreAccess } from "../permissions/access";
import { recordAudit } from "./audit";
import { addDaysYmd } from "./procurement-common";
import { storeToday } from "./sales";

/**
 * Revenue, stock value and gross profit (M3.2 hardening). Read models over recorded facts; nothing is estimated.
 *
 * - Revenue = the sales people recorded (daily_sales), at the price stored with each sale, less discounts and refunds.
 *   It is the value of what was sold, not money received: StockAI has no payment data.
 * - One figure per product and day. If several sources recorded the same day, the forecast's rule decides (manual, then
 *   POS, then CSV; newest version), so nothing counts twice.
 * - A currency is never added to another: every total is a list, one line per currency.
 * - Whatever is missing is counted in `quality` and makes the result INCOMPLETE. Gross profit is left out (null)
 *   unless every sale it covers has a price and a cost in the same currency.
 *
 * The functions return plain data with currency, period and quality, for screens, the API and later the assistant.
 */
export type Quality = "COMPLETE" | "INCOMPLETE" | "NO_DATA";
export type Period = { from: string; to: string; timezone: string };
export const PERIODS = ["today", "7d", "30d", "month"] as const;
export type PeriodName = (typeof PERIODS)[number];
export const MAX_PERIOD_DAYS = 366;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (s: string) => YMD.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** Days in the store's own calendar. `from` and `to` win over a named period. */
export function resolvePeriod(input: { period?: string; from?: string; to?: string }, timezone: string, now = new Date()): Period {
  const today = storeToday(timezone, now);
  if (input.from || input.to) {
    const { from, to } = input;
    if (!from || !to || !realDay(from) || !realDay(to) || from > to || daysBetween(from, to) > MAX_PERIOD_DAYS) {
      throw new AppError("VALIDATION_FAILED", "The period is not valid", [{ path: "from", message: `Two dates, at most ${MAX_PERIOD_DAYS} days` }]);
    }
    return { from, to, timezone };
  }
  const name = PERIODS.find((p) => p === input.period) ?? "30d";
  const from = name === "today" ? today : name === "7d" ? addDaysYmd(today, -6) : name === "month" ? `${today.slice(0, 7)}-01` : addDaysYmd(today, -29);
  return { from, to: today, timezone };
}

function requireFinance(access: StoreAccess, permission: "finance.read" | "finance.manage" = "finance.read") {
  if (!hasPermission(access, permission)) throw new AppError("FORBIDDEN", "You do not have permission for this action");
}
const storeInfo = async (access: StoreAccess) => ({
  ...(await getDb().store.findUniqueOrThrow({ where: { id: access.storeId }, select: { timezone: true, isSynthetic: true } })),
  // reports count in USDC (ADR-008), also in a store that began with another currency: an empty total is no old amount,
  // and old amounts come after the USDC ones, each in its own currency
  currency: DEFAULT_CURRENCY,
});

/** the currency of the reports first, then by code */
const byCurrency = (own: string) => (a: { currency: string }, b: { currency: string }) => Number(b.currency === own) - Number(a.currency === own) || a.currency.localeCompare(b.currency);

/** Movements of a type that happened within the period, in the store's calendar, and were not reversed later. */
const inPeriod = (p: Period) => Prisma.sql`
  m.happened_at >= (${p.from}::date::timestamp AT TIME ZONE ${p.timezone}) AND m.happened_at < ((${p.to}::date + 1)::timestamp AT TIME ZONE ${p.timezone})
  AND NOT EXISTS (SELECT 1 FROM inventory_movements c WHERE c.corrects_id = m.id)`;

/** The sale that counts for each product and day (same precedence as the forecast), with its latest amount. */
const countedSales = (storeId: string, p: Pick<Period, "from" | "to">, productId?: string) => Prisma.sql`
  SELECT DISTINCT ON (d.product_id, d.date) d.id, d.product_id, d.date, d.qty, d.source::text AS source, d.provenance
    FROM daily_sales d
   WHERE d.store_id = ${storeId}::uuid AND d.date BETWEEN ${p.from}::date AND ${p.to}::date AND d.source <> 'INFERRED' AND NOT d.missing_flag
     ${productId ? Prisma.sql`AND d.product_id = ${productId}::uuid` : Prisma.empty}
   ORDER BY d.product_id, d.date, CASE d.source::text WHEN 'MANUAL' THEN 1 WHEN 'POS' THEN 2 ELSE 3 END, d.snapshot_version DESC`;
/** the newest revision of an amount, looked up per sale or return */
const latestAmount = (on: Prisma.Sql) => Prisma.sql`LEFT JOIN LATERAL (SELECT x.id, x.currency, x.gross_minor, x.discount_minor, x.net_minor FROM sale_amounts x WHERE ${on} ORDER BY x.revision DESC LIMIT 1) a ON true`;

/* ---------------- revenue, cost of goods sold, gross profit ---------------- */

export type SalesQuality = {
  status: Quality;
  /** recorded sales (product and day) with a quantity above zero */
  saleLines: number;
  linesWithoutPrice: number;
  unitsWithoutPrice: number;
  returnsWithoutAmount: number;
  /** sales entered in the stock ledger only, with no daily sales record: their revenue is not known */
  stockOnlySales: number;
  /** sales whose cost is unknown: stock was not reduced, or the product had no cost */
  linesWithoutCost: number;
  /** sold in one currency, bought in another */
  linesInOtherCurrency: number;
  daysRecorded: number;
  daysInPeriod: number;
};
export type MoneyTotals = {
  currency: string;
  grossMinor: string;
  discountMinor: string;
  refundMinor: string;
  /** gross − discount − refunds */
  revenueMinor: string;
  /** null = cannot be worked out from the data */
  cogsMinor: string | null;
  grossProfitMinor: string | null;
  /** hundredths of a percent of revenue */
  marginBps: number | null;
};
export type ProductRevenue = MoneyTotals & { productId: string; name: string; sku: string; baseUnit: string; qty: number; complete: boolean };
export type RevenueSummary = {
  period: Period;
  currency: string;
  isSynthetic: boolean;
  totals: MoneyTotals[];
  /** one row per day and currency that has an amount */
  trend: { date: string; currency: string; revenueMinor: string }[];
  products: ProductRevenue[];
  quality: SalesQuality;
};

type Agg = {
  product_id: string | null; day: string | null; currency: string | null; lvl: number;
  gross: string; discount: string; refund: string; cogs: string; qty: number;
  sale_lines: number; no_price: number; units_no_price: number; no_refund: number; no_cost: number; mixed: number;
};

/** Revenue, cost of goods sold and gross profit of a period, in total, per day and per product. */
export async function revenueSummary(access: StoreAccess, period: Period, opts: { products?: number } = {}): Promise<RevenueSummary> {
  requireFinance(access);
  const db = getDb();
  const s = access.storeId;
  const [store, rows, [extra]] = await Promise.all([
    storeInfo(access),
    db.$queryRaw<Agg[]>`
      WITH sold AS (${countedSales(s, period)}),
      costed AS (
        -- the stock movement a manual sale made, unless it was reversed later
        SELECT m.source_id, m.product_id, e.value_delta, e.currency
          FROM inventory_movements m JOIN inventory_cost_entries e ON e.movement_id = m.id
         WHERE m.store_id = ${s}::uuid AND m.type = 'SALE' AND m.source_type = 'MANUAL' AND e.value_delta IS NOT NULL
           AND m.happened_at >= (${period.from}::date - 1)::timestamp AT TIME ZONE ${period.timezone}
           AND NOT EXISTS (SELECT 1 FROM inventory_movements c WHERE c.corrects_id = m.id)
      ),
      lines AS (
        SELECT d.product_id, d.date AS day, a.currency, d.qty,
               COALESCE(a.gross_minor, 0) AS gross, COALESCE(a.discount_minor, 0) AS discount, 0::bigint AS refund,
               CASE WHEN a.currency = k.currency THEN -k.value_delta ELSE 0 END AS cogs,
               (d.qty > 0)::int AS sale, (d.qty > 0 AND a.id IS NULL)::int AS no_price, 0 AS no_refund,
               (d.qty > 0 AND k.value_delta IS NULL)::int AS no_cost, (d.qty > 0 AND a.currency <> k.currency)::int AS mixed
          FROM sold d
          ${latestAmount(Prisma.sql`x.sale_id = d.id`)}
          LEFT JOIN costed k ON d.source = 'MANUAL' AND d.provenance = 'manual:' || k.source_id AND k.product_id = d.product_id
        UNION ALL
        SELECT m.product_id, (m.happened_at AT TIME ZONE ${period.timezone})::date, a.currency, -m.delta,
               0, 0, COALESCE(a.net_minor, 0),
               CASE WHEN a.currency = e.currency THEN -e.value_delta ELSE 0 END,
               0, 0, (a.id IS NULL)::int, (e.value_delta IS NULL)::int, (a.currency <> e.currency)::int
          FROM inventory_movements m
          ${latestAmount(Prisma.sql`x.movement_id = m.id`)}
          LEFT JOIN inventory_cost_entries e ON e.movement_id = m.id
         WHERE m.store_id = ${s}::uuid AND m.type = 'CUSTOMER_RETURN' AND ${inPeriod(period)}
      )
      SELECT product_id, day::text AS day, currency, GROUPING(product_id, day)::int AS lvl,
             SUM(gross)::text AS gross, SUM(discount)::text AS discount, SUM(refund)::text AS refund, SUM(cogs)::text AS cogs, SUM(qty)::int AS qty,
             SUM(sale)::int AS sale_lines, SUM(no_price)::int AS no_price, SUM(qty * no_price)::int AS units_no_price,
             SUM(no_refund)::int AS no_refund, SUM(no_cost)::int AS no_cost, COALESCE(SUM(mixed), 0)::int AS mixed
        FROM lines
       GROUP BY GROUPING SETS ((product_id, currency), (day, currency))`,
    db.$queryRaw<{ stock_only: number; days: number }[]>`
      SELECT (SELECT count(*)::int FROM inventory_movements m
               WHERE m.store_id = ${s}::uuid AND m.type = 'SALE' AND ${inPeriod(period)}
                 AND NOT EXISTS (SELECT 1 FROM daily_sales d WHERE d.store_id = m.store_id AND d.product_id = m.product_id AND d.provenance = 'manual:' || m.source_id)
                 AND NOT EXISTS (SELECT 1 FROM daily_sales d WHERE d.store_id = m.store_id AND d.product_id = m.product_id
                                    AND d.date = (m.happened_at AT TIME ZONE ${period.timezone})::date)) AS stock_only,
             (SELECT count(DISTINCT d.date)::int FROM daily_sales d WHERE d.store_id = ${s}::uuid AND d.date BETWEEN ${period.from}::date AND ${period.to}::date
                 AND d.source <> 'INFERRED' AND NOT d.missing_flag) AS days`,
  ]);
  const perProduct = rows.filter((r) => r.product_id !== null);
  const sum = (k: "sale_lines" | "no_price" | "units_no_price" | "no_refund" | "no_cost" | "mixed") => perProduct.reduce((n, r) => n + r[k], 0);
  const stockOnlySales = extra?.stock_only ?? 0;
  const recorded = (extra?.days ?? 0) > 0 || perProduct.length > 0;
  const quality: SalesQuality = {
    status: !recorded && stockOnlySales === 0 ? "NO_DATA" : sum("no_price") + sum("no_refund") + stockOnlySales > 0 ? "INCOMPLETE" : "COMPLETE",
    saleLines: sum("sale_lines"),
    linesWithoutPrice: sum("no_price"),
    unitsWithoutPrice: sum("units_no_price"),
    returnsWithoutAmount: sum("no_refund"),
    stockOnlySales,
    linesWithoutCost: sum("no_cost"),
    linesInOtherCurrency: sum("mixed"),
    daysRecorded: extra?.days ?? 0,
    daysInPeriod: daysBetween(period.from, period.to),
  };

  const gaps = (list: Agg[]) => list.some((r) => r.no_price + r.no_refund + r.no_cost + r.mixed > 0);
  const own = byCurrency(store.currency);
  const costKnown = quality.status === "COMPLETE" && !gaps(perProduct);
  const perCurrency = new Map<string, Agg[]>();
  const byProduct = new Map<string, Agg[]>();
  for (const r of perProduct) {
    if (r.currency) perCurrency.set(r.currency, [...(perCurrency.get(r.currency) ?? []), r]);
    byProduct.set(r.product_id!, [...(byProduct.get(r.product_id!) ?? []), r]);
  }
  const totals = [...perCurrency].map(([currency, list]) => money(currency, list, costKnown)).sort(own);
  // days were recorded and nothing was sold: that is a revenue of zero, not a missing figure
  if (totals.length === 0 && quality.status === "COMPLETE") totals.push(money(store.currency, [], true));

  const ranked = [...byProduct].flatMap(([productId, list]) => {
    const complete = !gaps(list);
    return list.filter((r) => r.currency).map((r) => ({ productId, qty: r.qty, complete, ...money(r.currency!, [r], complete) }));
  });
  ranked.sort((a, b) => own(a, b) || (BigInt(b.revenueMinor) > BigInt(a.revenueMinor) ? 1 : BigInt(b.revenueMinor) < BigInt(a.revenueMinor) ? -1 : a.productId.localeCompare(b.productId)));
  const top = ranked.slice(0, opts.products ?? 100);
  const names = new Map((await db.product.findMany({ where: { storeId: s, id: { in: top.map((r) => r.productId) } }, select: { id: true, name: true, sku: true, baseUnit: true } })).map((p) => [p.id, p]));
  return {
    period,
    currency: store.currency,
    isSynthetic: store.isSynthetic,
    totals,
    trend: rows
      .filter((r) => r.day !== null && r.currency !== null)
      .map((r) => ({ date: r.day!, currency: r.currency!, revenueMinor: revenueOf([r]).toString() }))
      .sort((a, b) => a.date.localeCompare(b.date) || own(a, b)),
    products: top.map((r) => ({ ...r, name: names.get(r.productId)!.name, sku: names.get(r.productId)!.sku, baseUnit: names.get(r.productId)!.baseUnit })),
    quality,
  };
}

const total = (list: Agg[], k: "gross" | "discount" | "refund" | "cogs") => list.reduce((n, r) => n + BigInt(r[k]), 0n);
const revenueOf = (list: Agg[]) => total(list, "gross") - total(list, "discount") - total(list, "refund");
function money(currency: string, list: Agg[], costKnown: boolean): MoneyTotals {
  const revenue = revenueOf(list);
  const cogs = costKnown ? total(list, "cogs") : null;
  const profit = cogs === null ? null : revenue - cogs;
  return {
    currency,
    grossMinor: total(list, "gross").toString(),
    discountMinor: total(list, "discount").toString(),
    refundMinor: total(list, "refund").toString(),
    revenueMinor: revenue.toString(),
    cogsMinor: cogs?.toString() ?? null,
    grossProfitMinor: profit?.toString() ?? null,
    marginBps: profit === null ? null : marginBps(revenue, profit),
  };
}

/** Gross profit alone, for callers that do not need the rest. */
export async function grossProfitSummary(access: StoreAccess, period: Period) {
  const { totals, quality, currency, isSynthetic } = await revenueSummary(access, period, { products: 0 });
  const status: Quality = quality.status === "NO_DATA" ? "NO_DATA" : totals.length > 0 && totals.every((t) => t.grossProfitMinor !== null) ? "COMPLETE" : "INCOMPLETE";
  return { period, currency, isSynthetic, totals, quality: { ...quality, status } };
}

/* ---------------- stock value ---------------- */

export type Total = { currency: string; minor: string };
export type StockValueRow = {
  productId: string; name: string; sku: string; baseUnit: string; onHand: number;
  valueMinor: string | null; currency: string | null; averageMinor: string | null;
  /** why the value is not known */
  gap: "COST_MISSING" | "MIXED_CURRENCY" | null;
  risk: string | null;
};
type StockRow = { product_id: string; name: string; sku: string; base_unit: string; on_hand: number; qty: number | null; value_minor: string | null; currency: string | null; gap: StockValueRow["gap"]; risk: string | null };
const toStockRow = (r: StockRow): StockValueRow => {
  const current = r.qty === r.on_hand;
  const value = current && r.value_minor !== null ? BigInt(r.value_minor) : null;
  return {
    productId: r.product_id, name: r.name, sku: r.sku, baseUnit: r.base_unit, onHand: r.on_hand,
    valueMinor: value?.toString() ?? null, currency: value === null ? null : r.currency, averageMinor: averageCost({ qty: r.on_hand, value })?.toString() ?? null,
    gap: value !== null ? null : (current && r.gap) || "COST_MISSING", risk: r.risk,
  };
};

/**
 * What the goods in the store cost (moving weighted average), today. Only received and counted stock: goods on their
 * way, and damaged or refused units, never enter the ledger. Selling prices are never used.
 * Dead stock and overstock are the products the latest forecast run put in those groups.
 */
export async function inventoryValuation(access: StoreAccess, opts: { products?: number; missing?: number } = {}) {
  requireFinance(access);
  const db = getDb();
  const s = access.storeId;
  const [store, run] = await Promise.all([storeInfo(access), latestDoneRun(db, s)]);
  const base = Prisma.sql`
    FROM inventory_balances b
    JOIN products p ON p.id = b.product_id AND p.store_id = b.store_id
    LEFT JOIN inventory_costs c ON c.product_id = b.product_id AND c.store_id = b.store_id
    LEFT JOIN forecast_results f ON f.product_id = b.product_id AND f.store_id = b.store_id AND f.run_id = ${run?.id ?? null}::uuid
   WHERE b.store_id = ${s}::uuid AND b.on_hand > 0`;
  const cols = Prisma.sql`b.product_id, p.name, p.sku, p.base_unit, b.on_hand, c.qty, c.value_minor::text AS value_minor, c.currency, c.gap, f.risk::text AS risk`;
  const known = Prisma.sql`c.qty = b.on_hand AND c.value_minor IS NOT NULL`;
  const [groups, top, missing, [sync]] = await Promise.all([
    db.$queryRaw<{ currency: string | null; risk: string | null; known: boolean; products: number; units: number; value: string }[]>`
      SELECT CASE WHEN ${known} THEN c.currency END AS currency, f.risk::text AS risk, COALESCE(${known}, false) AS known,
             count(*)::int AS products, SUM(b.on_hand)::float8 AS units, COALESCE(SUM(c.value_minor) FILTER (WHERE ${known}), 0)::text AS value
        ${base} GROUP BY 1, 2, 3`,
    db.$queryRaw<StockRow[]>`SELECT ${cols} ${base} AND ${known} ORDER BY (c.currency = ${store.currency}) DESC, c.currency, c.value_minor DESC, p.name, p.id LIMIT ${opts.products ?? 100}`,
    db.$queryRaw<StockRow[]>`SELECT ${cols} ${base} AND NOT COALESCE(${known}, false) ORDER BY b.on_hand DESC, p.name, p.id LIMIT ${opts.missing ?? 100}`,
    db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${base} AND (c.product_id IS NULL OR c.qty <> b.on_hand)`,
  ]);
  const totalsOf = (keep: (risk: string | null) => boolean) => {
    const by = new Map<string, bigint>();
    let products = 0;
    let withoutCost = 0;
    for (const g of groups) {
      if (!keep(g.risk)) continue;
      products += g.products;
      if (g.known && g.currency) by.set(g.currency, (by.get(g.currency) ?? 0n) + BigInt(g.value));
      if (!g.known) withoutCost += g.products;
    }
    return { totals: [...by].map(([currency, v]): Total => ({ currency, minor: v.toString() })).sort(byCurrency(store.currency)), products, withoutCost };
  };
  const all = totalsOf(() => true);
  const status = (t: { products: number; withoutCost: number }): Quality => (t.products === 0 ? "NO_DATA" : t.withoutCost > 0 ? "INCOMPLETE" : "COMPLETE");
  const riskGroup = (risk: string) => {
    if (!run) return { totals: [] as Total[], products: 0, withoutCost: 0, status: "NO_DATA" as Quality };
    const t = totalsOf((r) => r === risk);
    // the forecast ran and found none: zero is a real answer
    return { ...t, status: t.products === 0 ? ("COMPLETE" as Quality) : status(t) };
  };
  return {
    asOf: new Date().toISOString(),
    currency: store.currency,
    isSynthetic: store.isSynthetic,
    totals: all.totals,
    quality: {
      status: status(all),
      products: all.products,
      productsWithoutCost: all.withoutCost,
      unitsWithoutCost: groups.reduce((n, g) => n + (g.known ? 0 : g.units), 0),
      /** products whose recorded purchases have not been worked through yet (POST finance/costs/sync) */
      productsToSync: sync?.n ?? 0,
    },
    deadStock: riskGroup("DEAD_STOCK"),
    overstock: riskGroup("OVERSTOCK"),
    forecastAsOf: run ? run.asOf.toISOString().slice(0, 10) : null,
    products: top.map(toStockRow),
    missing: missing.map(toStockRow),
  };
}
export type InventoryValuation = Awaited<ReturnType<typeof inventoryValuation>>;

export async function deadStockValue(access: StoreAccess) {
  const v = await inventoryValuation(access, { products: 0, missing: 0 });
  return { asOf: v.asOf, forecastAsOf: v.forecastAsOf, currency: v.currency, ...v.deadStock };
}

/** Goods that entered stock in the period, at their recorded cost. Orders that were not received are not in it. */
export async function purchasesSummary(access: StoreAccess, period: Period) {
  requireFinance(access);
  const [store, rows] = await Promise.all([
    storeInfo(access),
    getDb().$queryRaw<{ currency: string | null; value: string; receipts: number; missing: number }[]>`
      SELECT e.currency, COALESCE(SUM(e.value_delta), 0)::text AS value, count(*)::int AS receipts, count(*) FILTER (WHERE e.value_delta IS NULL)::int AS missing
        FROM inventory_movements m LEFT JOIN inventory_cost_entries e ON e.movement_id = m.id
       WHERE m.store_id = ${access.storeId}::uuid AND m.type = 'RECEIPT' AND ${inPeriod(period)}
       GROUP BY e.currency`,
  ]);
  const receipts = rows.reduce((n, r) => n + r.receipts, 0);
  const withoutCost = rows.reduce((n, r) => n + r.missing, 0);
  return {
    period,
    currency: store.currency,
    totals: rows.flatMap((r) => (r.currency ? [{ currency: r.currency, minor: r.value }] : [])).sort(byCurrency(store.currency)),
    quality: { status: (receipts === 0 ? "NO_DATA" : withoutCost > 0 ? "INCOMPLETE" : "COMPLETE") as Quality, receipts, receiptsWithoutCost: withoutCost },
  };
}

/** Average cost of one product now, and how it changed: every entry with the average after it. */
export async function productCostSummary(access: StoreAccess, productId: string, limit = 50) {
  requireFinance(access);
  if (!isUuid(productId)) throw new AppError("NOT_FOUND", "Product not found");
  const db = getDb();
  const [row] = await db.$queryRaw<StockRow[]>`
    SELECT p.id AS product_id, p.name, p.sku, p.base_unit, COALESCE(b.on_hand, 0) AS on_hand, c.qty, c.value_minor::text AS value_minor, c.currency, c.gap, NULL AS risk
      FROM products p
      LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.store_id = p.store_id
      LEFT JOIN inventory_costs c ON c.product_id = p.id AND c.store_id = p.store_id
     WHERE p.store_id = ${access.storeId}::uuid AND p.id = ${productId}::uuid`;
  if (!row) throw new AppError("NOT_FOUND", "Product not found");
  const entries = await db.inventoryCostEntry.findMany({
    where: { storeId: access.storeId, productId },
    orderBy: { seq: "desc" },
    take: limit,
    include: { movement: { select: { type: true, happenedAt: true } } },
  });
  const now = toStockRow(row);
  return {
    ...now,
    quality: { status: (now.onHand === 0 ? "NO_DATA" : now.valueMinor === null ? "INCOMPLETE" : "COMPLETE") as Quality, gap: now.onHand === 0 ? null : now.gap },
    history: entries.map((e) => ({
      seq: e.seq,
      at: (e.movement?.happenedAt ?? e.createdAt).toISOString(),
      /** null = a person set the cost */
      type: e.movement?.type ?? null,
      basis: e.basis,
      qtyDelta: e.qtyDelta,
      valueDeltaMinor: e.valueDelta?.toString() ?? null,
      currency: e.currency,
      qtyAfter: e.qtyAfter,
      averageMinor: averageCost({ qty: e.qtyAfter, value: e.valueAfter })?.toString() ?? null,
      reason: e.reason,
    })),
  };
}

/** What the quantities suggested by the latest forecast would cost at the last known purchase prices. An estimate. */
export async function restockingCost(access: StoreAccess) {
  requireFinance(access);
  const db = getDb();
  const [store, run] = await Promise.all([storeInfo(access), latestDoneRun(db, access.storeId)]);
  const rows = run
    ? await db.$queryRaw<{ currency: string | null; value: string; products: number; missing: number }[]>`
        SELECT CASE WHEN expected_cost_vnd IS NOT NULL THEN cost_currency END AS currency, COALESCE(SUM(expected_cost_vnd), 0)::text AS value,
               count(*)::int AS products, count(*) FILTER (WHERE expected_cost_vnd IS NULL)::int AS missing
          FROM forecast_results
         WHERE store_id = ${access.storeId}::uuid AND run_id = ${run.id}::uuid AND replenishment ->> 'orderRecommended' = 'true'
         GROUP BY 1`
    : [];
  const withoutCost = rows.reduce((n, r) => n + r.missing, 0);
  return {
    estimate: true as const,
    forecastAsOf: run ? run.asOf.toISOString().slice(0, 10) : null,
    currency: store.currency,
    totals: rows.flatMap((r) => (r.currency ? [{ currency: r.currency, minor: r.value }] : [])).sort(byCurrency(store.currency)),
    quality: { status: (!run ? "NO_DATA" : withoutCost > 0 ? "INCOMPLETE" : "COMPLETE") as Quality, products: rows.reduce((n, r) => n + r.products, 0), productsWithoutCost: withoutCost },
  };
}

/* ---------------- filling in what is missing ---------------- */

export type OpenSale = { saleId: string; productId: string; name: string; sku: string; baseUnit: string; date: string; qty: number };
export type OpenReturn = { movementId: string; productId: string; name: string; sku: string; baseUnit: string; date: string; qty: number };

/** Sales without a price and returns without a refund amount, newest first. */
export async function missingAmounts(access: StoreAccess, period: Period, limit = 100): Promise<{ sales: OpenSale[]; returns: OpenReturn[] }> {
  requireFinance(access);
  const db = getDb();
  const s = access.storeId;
  const [sales, returns] = await Promise.all([
    db.$queryRaw<OpenSale[]>`
      WITH sold AS (${countedSales(s, period)})
      SELECT d.id AS "saleId", d.product_id AS "productId", p.name, p.sku, p.base_unit AS "baseUnit", d.date::text AS date, d.qty
        FROM sold d JOIN products p ON p.id = d.product_id
       WHERE d.qty > 0 AND NOT EXISTS (SELECT 1 FROM sale_amounts a WHERE a.sale_id = d.id)
       ORDER BY d.date DESC, p.name, p.id LIMIT ${limit}`,
    db.$queryRaw<OpenReturn[]>`
      SELECT m.id AS "movementId", m.product_id AS "productId", p.name, p.sku, p.base_unit AS "baseUnit", (m.happened_at AT TIME ZONE ${period.timezone})::date::text AS date, m.delta AS qty
        FROM inventory_movements m JOIN products p ON p.id = m.product_id
       WHERE m.store_id = ${s}::uuid AND m.type = 'CUSTOMER_RETURN' AND ${inPeriod(period)}
         AND NOT EXISTS (SELECT 1 FROM sale_amounts a WHERE a.movement_id = m.id)
       ORDER BY m.happened_at DESC, m.id LIMIT ${limit}`,
  ]);
  return { sales, returns };
}

/** Enters or changes the amount of one sale or one return. The earlier amount stays as an older revision. */
export async function setSaleAmount(access: StoreAccess, input: SaleAmountInput, requestId?: string) {
  requireFinance(access, "finance.manage");
  try {
    return await getDb().$transaction(async (tx) => {
      const subject = input.saleId
        ? await tx.dailySale.findFirst({ where: { id: input.saleId, storeId: access.storeId }, select: { productId: true, qty: true } })
        : await tx.inventoryMovement
            .findFirst({ where: { id: input.movementId, storeId: access.storeId, type: "CUSTOMER_RETURN" }, select: { productId: true, delta: true } })
            .then((m) => m && { productId: m.productId, qty: m.delta });
      if (!subject) throw new AppError("NOT_FOUND", "Sale not found");
      const key = input.saleId ? { saleId: input.saleId } : { movementId: input.movementId! };
      const last = await tx.saleAmount.findFirst({ where: { storeId: access.storeId, ...key }, orderBy: { revision: "desc" } });
      if ((last?.revision ?? 0) !== input.expectedRevision) throw new AppError("VERSION_CONFLICT", "This amount was changed by someone else", { currentRevision: last?.revision ?? 0 });
      const amount = BigInt(input.amountMinor);
      const discount = BigInt(input.discountMinor ?? 0);
      if (input.saleId && discount > amount * BigInt(subject.qty)) {
        throw new AppError("VALIDATION_FAILED", "The discount is more than the sale", [{ path: "discountMinor", message: "More than the sale" }]);
      }
      const a = input.saleId ? saleAmount(amount, subject.qty, discount) : { gross: amount, discount: 0n, net: amount };
      const row = await tx.saleAmount.create({
        data: {
          storeId: access.storeId, productId: subject.productId, ...key, revision: input.expectedRevision + 1, qty: subject.qty, currency: input.currency,
          unitPriceMinor: input.saleId ? amount : null, grossMinor: a.gross, discountMinor: a.discount, netMinor: a.net,
          source: "COMPLETED", reason: input.reason ?? null, actorId: access.userId,
        },
      });
      const out = (r: typeof row) => ({ ...key, revision: r.revision, currency: r.currency, netMinor: r.netMinor.toString(), discountMinor: r.discountMinor.toString() });
      await recordAudit(tx, {
        storeId: access.storeId, actorId: access.userId, action: "sale.amount", resource: "sale_amount", resourceId: row.id, requestId,
        before: last ? out(last) : undefined, after: { ...out(row), reason: input.reason ?? null },
      });
      return out(row);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("VERSION_CONFLICT", "This amount was changed by someone else");
    throw err;
  }
}

/** One price for all sales of a product in a range that have none. Existing prices are left alone. */
export async function fillMissingPrices(access: StoreAccess, input: MissingPricesInput, requestId?: string) {
  requireFinance(access, "finance.manage");
  if (daysBetween(input.from, input.to) > 3 * MAX_PERIOD_DAYS) throw new AppError("VALIDATION_FAILED", "The period is too long", [{ path: "from", message: "At most three years" }]);
  try {
    return await getDb().$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: input.productId, storeId: access.storeId }, select: { id: true } });
      if (!product) throw new AppError("NOT_FOUND", "Product not found");
      const open = await tx.$queryRaw<{ id: string; qty: number }[]>`
        WITH sold AS (${countedSales(access.storeId, input, input.productId)})
        SELECT id, qty FROM sold d WHERE qty > 0 AND NOT EXISTS (SELECT 1 FROM sale_amounts a WHERE a.sale_id = d.id)`;
      const unit = BigInt(input.unitPriceMinor);
      await tx.saleAmount.createMany({
        data: open.map((d) => {
          const a = saleAmount(unit, d.qty);
          return { storeId: access.storeId, productId: input.productId, saleId: d.id, qty: d.qty, currency: input.currency, unitPriceMinor: unit, grossMinor: a.gross, netMinor: a.net, source: "COMPLETED", actorId: access.userId };
        }),
      });
      if (open.length) {
        await recordAudit(tx, { storeId: access.storeId, actorId: access.userId, action: "sale.prices_filled", resource: "product", resourceId: input.productId, after: { ...input, sales: open.length }, requestId });
      }
      return { filled: open.length };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("VERSION_CONFLICT", "Some of these sales were just given a price");
    throw err;
  }
}
