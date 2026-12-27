import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTextPdf, SYNTHETIC_INVOICE_LINES } from "@stockai/documents/fixtures";
import { drainJobs, PdfTextProvider } from "@stockai/documents";
import { drainForecastJobs } from "@stockai/forecast/job";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const revenueRoute = await import("@/app/api/v1/stores/[storeId]/finance/revenue/route");
const amountsRoute = await import("@/app/api/v1/stores/[storeId]/finance/amounts/route");
const costRoute = await import("@/app/api/v1/stores/[storeId]/finance/costs/[productId]/route");
const valueRoute = await import("@/app/api/v1/stores/[storeId]/finance/inventory-value/route");
const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const inv = await import("@/lib/server/services/inventory");
const fin = await import("@/lib/server/services/finance");
const fc = await import("@/lib/server/services/forecast");
const costs = await import("@/lib/server/services/costs");
const sales = await import("@/lib/server/services/sales");
const imports = await import("@/lib/server/services/imports");
const docs = await import("@/lib/server/services/documents");
const { createStore } = await import("@/lib/server/services/stores");
const { updateProduct } = await import("@/lib/server/services/products");
const { createSupplier } = await import("@/lib/server/services/suppliers");
const { createQuote, confirmQuote, getQuote } = await import("@/lib/server/services/quotes");
const { createOrder, submitOrder, approveOrder } = await import("@/lib/server/services/orders");
const { createSupplierLink, respondSupplierLink } = await import("@/lib/server/services/supplier-links");
const { receiveGoods } = await import("@/lib/server/services/receipts");
const { getStorage } = await import("@/lib/server/services/uploads");
const { makeStore, makeProduct, makeUser, addMemberDirect, expectCode } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });
const get = (path: string) => new Request(`${ORIGIN}/api/v1/stores/${path}`, { headers: { origin: ORIGIN } });
const post = (path: string, body: unknown, key = randomUUID()) =>
  new Request(`${ORIGIN}/api/v1/stores/${path}`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, origin: ORIGIN }, body: JSON.stringify(body) });
const VN = "Asia/Ho_Chi_Minh";
const today = (tz = VN) => sales.storeToday(tz);
const daysAgo = (n: number, tz = VN) => new Date(Date.parse(`${today(tz)}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

const currency = "USDC" as const;

/** Every new amount is in USDC (ADR-008). */
async function shop(timezone = VN) {
  const owner = timezone === VN ? null : await makeUser("owner");
  const made = owner
    ? { owner, store: await createStore(owner, { name: "Global store", category: "GROCERY", mode: "WEB2_VND", timezone, country: "SG" }) }
    : await makeStore("Finance store");
  const access = await requireStoreAccess(made.owner, made.store.id, "finance.manage");
  session.actor = made.owner;
  const product = (over: object = {}) => makeProduct(made.owner, made.store.id, { packSize: 1, priceMinor: null, ...over });
  const move = (productId: string, type: "OPENING" | "RECEIPT" | "SALE" | "SHRINKAGE" | "CUSTOMER_RETURN" | "SUPPLIER_RETURN", qty: number, minor?: bigint | number, currency: "USDC" = "USDC") =>
    inv.recordMovement(access, { productId, type, qty, reason: "test", ...(minor === undefined ? {} : { amount: { minor: String(minor), currency } }) });
  const sell = (lines: Parameters<typeof sales.recordDailySales>[1]["lines"], date = today(timezone), deductStock = true) => sales.recordDailySales(access, { date, deductStock, lines });
  const revenue = (period: Parameters<typeof fin.resolvePeriod>[0] = { period: "30d" }) => fin.revenueSummary(access, fin.resolvePeriod(period, timezone));
  const cost = async (productId: string) => fin.productCostSummary(access, productId);
  return { ...made, access, product, move, sell, revenue, cost, timezone };
}

/** The amount of a sale as the released version stored it for a VND store. */
async function legacySaleAmount(storeId: string, productId: string, unit: bigint) {
  const sale = await getDb().dailySale.findFirstOrThrow({ where: { storeId, productId } });
  await getDb().saleAmount.create({ data: { storeId, productId, saleId: sale.id, qty: sale.qty, currency: "VND", unitPriceMinor: unit, grossMinor: unit * BigInt(sale.qty), discountMinor: 0n, netMinor: unit * BigInt(sale.qty), source: "ENTERED" } });
}

/** order → approved → confirmed by the supplier, ready to receive */
async function order(s: Awaited<ReturnType<typeof shop>>, productId: string, qty: number, unitPriceMinor: string) {
  const supplier = await createSupplier(s.access, { name: `Supplier ${randomUUID().slice(0, 6)}`, phone: "0900000001" });
  const q = await createQuote(s.access, { supplierId: supplier.id as string, currency, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), shippingFeeMinor: "0", lines: [{ productId, unitPriceMinor, moqUnits: 1, leadDays: 2 }] });
  await confirmQuote(s.access, q.id, (await getQuote(s.access, q.id)).version);
  let o = await createOrder(s.access, { supplierId: supplier.id as string, quoteId: q.id, lines: [{ productId, qtyOrdered: qty }] });
  o = await submitOrder(s.access, o.id, o.version);
  await approveOrder(s.access, o.id, { revision: o.revision, approvedHash: o.contentHash });
  const link = await createSupplierLink(s.access, o.id, {});
  await respondSupplierLink(link.url.split("#").pop()!, { decision: "CONFIRMED" });
  return { id: o.id as string, lineId: o.lines[0]!.id as string };
}

beforeEach(() => {
  session.actor = null;
});

describe("revenue", () => {
  it("price × quantity − discount, stored with the sale; a later price change does not touch it", async () => {
    const s = await shop();
    const p = await s.product({ priceMinor: "10000", priceCurrency: "USDC" });
    await s.move(p.id, "OPENING", 50, 300_000);
    await s.sell([{ productId: p.id, qty: 7, unitPriceMinor: "10000", currency: "USDC", discountMinor: "5000" }]);
    await updateProduct(s.access, p.id, 1, { priceMinor: "99000", priceCurrency: "USDC" });
    const r = await s.revenue({ period: "today" });
    expect(r.totals).toEqual([{ currency: "USDC", grossMinor: "70000", discountMinor: "5000", refundMinor: "0", revenueMinor: "65000", cogsMinor: "42000", grossProfitMinor: "23000", marginBps: 3538 }]);
    expect(r.quality).toMatchObject({ status: "COMPLETE", saleLines: 1, linesWithoutPrice: 0, daysRecorded: 1, daysInPeriod: 1 });
    expect(r.trend).toEqual([{ date: today(), currency: "USDC", revenueMinor: "65000" }]);
    expect(r.products).toMatchObject([{ productId: p.id, qty: 7, revenueMinor: "65000", complete: true }]);
  });

  it("USDC keeps six decimals", async () => {
    const s = await shop("Asia/Singapore");
    const p = await s.product();
    await s.move(p.id, "OPENING", 3, 1_000_001);
    await s.sell([{ productId: p.id, qty: 3, unitPriceMinor: "1234567", currency: "USDC" }]);
    expect((await s.revenue()).totals).toMatchObject([{ currency: "USDC", revenueMinor: "3703701", cogsMinor: "1000001", grossProfitMinor: "2703700" }]);
  });

  it("amounts recorded in VND before USDC-only stay in VND: a second total, never added or converted", async () => {
    const s = await shop();
    const [a, b] = [await s.product(), await s.product()];
    await s.sell([{ productId: a.id, qty: 1, unitPriceMinor: null }, { productId: b.id, qty: 2, unitPriceMinor: "1500000", currency: "USDC" }], today(), false);
    await legacySaleAmount(s.store.id, a.id, 20_000n);
    const r = await s.revenue();
    expect(r.totals.map((t) => [t.currency, t.revenueMinor])).toEqual([["USDC", "3000000"], ["VND", "20000"]]);
    expect(r.trend).toHaveLength(2);
  });

  it("a store that began in VND: empty totals are in USDC, and USDC comes before the old amounts", async () => {
    const s = await shop();
    await getDb().store.update({ where: { id: s.store.id }, data: { currency: "VND" } });
    expect((await fin.inventoryValuation(s.access)).currency).toBe("USDC");
    expect((await fin.purchasesSummary(s.access, fin.resolvePeriod({ period: "30d" }, VN))).currency).toBe("USDC");
    const [a, b] = [await s.product(), await s.product()];
    for (const p of [a, b]) await s.move(p.id, "OPENING", 10, 60_000);
    await s.sell([{ productId: a.id, qty: 1, unitPriceMinor: null }, { productId: b.id, qty: 2, unitPriceMinor: "1500000", currency: "USDC" }], today(), false);
    await legacySaleAmount(s.store.id, a.id, 20_000n);
    expect((await s.revenue()).totals.map((t) => [t.currency, t.revenueMinor])).toEqual([["USDC", "3000000"], ["VND", "20000"]]);
  });

  it("a shelf price left over in VND stands for no new sale", async () => {
    const s = await shop();
    const p = await s.product();
    await getDb().product.update({ where: { id: p.id }, data: { priceMinor: 10_000n, priceCurrency: "VND" } });
    expect((await s.sell([{ productId: p.id, qty: 2 }], today(), false)).withoutPrice).toBe(1);
    expect(await getDb().saleAmount.count({ where: { storeId: s.store.id } })).toBe(0);
  });

  it("the shelf price stands in only for days on which it was already in force", async () => {
    const s = await shop();
    const p = await s.product({ priceMinor: "10000", priceCurrency: "USDC" });
    const q = await s.product();
    expect((await s.sell([{ productId: p.id, qty: 2 }, { productId: q.id, qty: 1 }], today(), false)).withoutPrice).toBe(1);
    // the product and its price did not exist yesterday
    expect((await s.sell([{ productId: p.id, qty: 5 }], daysAgo(1), false)).withoutPrice).toBe(1);
    // null says "not known", also today
    const other = await s.product({ priceMinor: "7000", priceCurrency: "USDC" });
    expect((await s.sell([{ productId: other.id, qty: 5, unitPriceMinor: null }], today(), false)).withoutPrice).toBe(1);
    expect((await getDb().saleAmount.findMany({ where: { storeId: s.store.id } })).map((a) => [a.source, a.netMinor])).toEqual([["SHELF_PRICE", 20_000n]]);
    const r = await s.revenue();
    expect(r.quality).toMatchObject({ status: "INCOMPLETE", saleLines: 4, linesWithoutPrice: 3, unitsWithoutPrice: 11 });
    expect(r.totals).toMatchObject([{ revenueMinor: "20000", grossProfitMinor: null, marginBps: null }]);
  });

  it("no sales recorded is 'no data'; a day recorded with zero sold is a revenue of zero", async () => {
    const s = await shop();
    const p = await s.product();
    expect(await s.revenue()).toMatchObject({ totals: [], trend: [], products: [], quality: { status: "NO_DATA" } });
    await s.sell([{ productId: p.id, qty: 0 }]);
    expect(await s.revenue()).toMatchObject({ totals: [{ currency: "USDC", revenueMinor: "0", marginBps: null }], quality: { status: "COMPLETE", saleLines: 0 } });
  });

  it("goods received, orders and stock movements are not revenue; a sale only in the ledger is reported as missing", async () => {
    const s = await shop();
    const p = await s.product({ priceMinor: "10000", priceCurrency: "USDC" });
    await s.move(p.id, "RECEIPT", 20, 100_000);
    const o = await order(s, p.id, 10, "6000");
    await receiveGoods(s.access, o.id, { deliveryRef: "D-1", lines: [{ orderLineId: o.lineId, qtyGood: 10 }] });
    expect((await s.revenue()).quality.status).toBe("NO_DATA");
    await s.move(p.id, "SALE", 3);
    expect(await s.revenue()).toMatchObject({ totals: [], quality: { status: "INCOMPLETE", stockOnlySales: 1 } });
  });

  it("one day recorded by two sources counts once, manual entry first", async () => {
    const s = await shop();
    const p = await s.product({ sku: "DUP-1" });
    await imports.applyImport(s.access, { kind: "SALES", fileName: "pos.csv", content: `sku,date,qty,unit_price,currency,source\nDUP-1,${today()},9,0.01,USDC,POS\n` });
    expect((await s.revenue()).totals[0]!.revenueMinor).toBe("90000");
    await s.sell([{ productId: p.id, qty: 4, unitPriceMinor: "10000", currency: "USDC" }], today(), false);
    expect((await s.revenue()).totals[0]!.revenueMinor).toBe("40000");
  });

  it("customer returns lower revenue and cost by the refund and the average cost", async () => {
    const s = await shop();
    const p = await s.product();
    await s.move(p.id, "OPENING", 10, 60_000);
    await s.sell([{ productId: p.id, qty: 4, unitPriceMinor: "10000", currency: "USDC" }]);
    await s.move(p.id, "CUSTOMER_RETURN", 1, 10_000);
    expect((await s.revenue()).totals).toMatchObject([{ refundMinor: "10000", revenueMinor: "30000", cogsMinor: "18000", grossProfitMinor: "12000", marginBps: 4000 }]);
    const open = await s.move(p.id, "CUSTOMER_RETURN", 1);
    expect(await s.revenue()).toMatchObject({ totals: [{ grossProfitMinor: null }], quality: { status: "INCOMPLETE", returnsWithoutAmount: 1 } });
    await fin.setSaleAmount(s.access, { movementId: open.id, currency: "USDC", amountMinor: "8000", expectedRevision: 0 });
    expect(await s.revenue()).toMatchObject({ totals: [{ refundMinor: "18000", cogsMinor: "12000" }], quality: { status: "COMPLETE" } });
    // a return entered by mistake and reversed no longer counts
    await inv.correctMovement(s.access, open.id, "entered twice");
    expect((await s.revenue()).totals).toMatchObject([{ refundMinor: "10000", cogsMinor: "18000" }]);
  });

  it("days follow the store's time zone and periods are checked", () => {
    const now = new Date("2026-12-25T18:30:00Z"); // 26 December in Vietnam, 25 December in New York
    expect(fin.resolvePeriod({ period: "today" }, VN, now)).toEqual({ from: "2026-12-26", to: "2026-12-26", timezone: VN });
    expect(fin.resolvePeriod({ period: "7d" }, "America/New_York", now)).toMatchObject({ from: "2026-12-19", to: "2026-12-25" });
    expect(fin.resolvePeriod({ period: "month" }, VN, now)).toMatchObject({ from: "2026-12-01", to: "2026-12-26" });
    expect(fin.resolvePeriod({ from: "2026-01-01", to: "2026-12-31" }, VN, now)).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
    for (const bad of [{ from: "2026-02-30", to: "2026-03-01" }, { from: "2026-03-02", to: "2026-03-01" }, { from: "2024-01-01", to: "2026-01-01" }, { from: "2026-01-01" }]) {
      expect(() => fin.resolvePeriod(bad, VN, now)).toThrow();
    }
  });

  it("a return just before midnight belongs to the store's day, not to the UTC day", async () => {
    const s = await shop("America/New_York");
    const p = await s.product();
    await s.move(p.id, "OPENING", 5, 5_000_000);
    const m = await inv.recordMovement(s.access, { productId: p.id, type: "CUSTOMER_RETURN", qty: 1, happenedAt: "2026-12-02T03:30:00Z", amount: { minor: "1000000", currency: "USDC" } });
    expect(m.id).toBeTruthy();
    expect((await s.revenue({ from: "2026-12-01", to: "2026-12-01" })).trend).toEqual([{ date: "2026-12-01", currency: "USDC", revenueMinor: "-1000000" }]);
    expect((await s.revenue({ from: "2026-12-02", to: "2026-12-02" })).trend).toEqual([]);
  });
});

describe("missing prices are entered by a person, with history", () => {
  it("a first price, then a change that needs a reason; each is audited and nothing is overwritten", async () => {
    const s = await shop();
    const p = await s.product();
    await s.sell([{ productId: p.id, qty: 3 }], daysAgo(2), false);
    const period = fin.resolvePeriod({ period: "7d" }, VN);
    const { sales: open } = await fin.missingAmounts(s.access, period);
    expect(open).toMatchObject([{ productId: p.id, qty: 3, date: daysAgo(2) }]);
    const url = `${s.store.id}/finance/amounts`;
    const body = { saleId: open[0]!.saleId, currency: "USDC", amountMinor: "12000", expectedRevision: 0 };
    const key = randomUUID();
    expect((await amountsRoute.POST(post(url, body, key), ctx({ storeId: s.store.id }))).status).toBe(200);
    // the same request again (double click, network retry) changes nothing
    expect((await amountsRoute.POST(post(url, body, key), ctx({ storeId: s.store.id }))).headers.get("idempotency-replayed")).toBe("true");
    expect((await s.revenue()).totals).toMatchObject([{ revenueMinor: "36000" }]);
    expect((await amountsRoute.POST(post(url, body), ctx({ storeId: s.store.id }))).status).toBe(409);
    expect((await amountsRoute.POST(post(url, { ...body, expectedRevision: 1, amountMinor: "11000" }), ctx({ storeId: s.store.id }))).status).toBe(422); // no reason
    await fin.setSaleAmount(s.access, { ...body, currency: "USDC", expectedRevision: 1, amountMinor: "11000", reason: "typo in the price" });
    expect((await s.revenue()).totals).toMatchObject([{ revenueMinor: "33000" }]);
    expect(await getDb().saleAmount.count({ where: { saleId: open[0]!.saleId } })).toBe(2);
    expect(await getDb().auditEvent.count({ where: { storeId: s.store.id, action: "sale.amount" } })).toBe(2);
    await expect(getDb().saleAmount.updateMany({ where: { storeId: s.store.id }, data: { netMinor: 1n } })).rejects.toThrow(/append-only/);
    await expectCode(fin.setSaleAmount(s.access, { saleId: open[0]!.saleId, currency: "USDC", amountMinor: "1", discountMinor: "4", expectedRevision: 2, reason: "test" }), "VALIDATION_FAILED");
  });

  it("two people at the same moment: one wins, the other is told", async () => {
    const s = await shop();
    const p = await s.product();
    await s.sell([{ productId: p.id, qty: 1 }], daysAgo(1), false);
    const saleId = (await fin.missingAmounts(s.access, fin.resolvePeriod({ period: "7d" }, VN))).sales[0]!.saleId;
    const r = await Promise.allSettled([1, 2, 3].map((n) => fin.setSaleAmount(s.access, { saleId, currency: "USDC", amountMinor: String(n), expectedRevision: 0 })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.flatMap((x) => (x.status === "rejected" ? [x.reason.code] : []))).toEqual(["VERSION_CONFLICT", "VERSION_CONFLICT"]);
  });

  it("one price for all days of a product that have none leaves the others alone", async () => {
    const s = await shop();
    const p = await s.product();
    await s.sell([{ productId: p.id, qty: 1, unitPriceMinor: "5000", currency: "USDC" }], daysAgo(3), false);
    await s.sell([{ productId: p.id, qty: 2 }], daysAgo(2), false);
    await s.sell([{ productId: p.id, qty: 3 }], daysAgo(1), false);
    const input = { productId: p.id, from: daysAgo(5), to: today(), unitPriceMinor: "6000", currency: "USDC" as const };
    expect(await fin.fillMissingPrices(s.access, input)).toEqual({ filled: 2 });
    expect(await fin.fillMissingPrices(s.access, input)).toEqual({ filled: 0 });
    expect((await s.revenue()).totals).toMatchObject([{ revenueMinor: "35000" }]);
  });

  it("CSV: price, discount and currency are optional and checked", async () => {
    const s = await shop();
    await s.product({ sku: "CSV-1" });
    const file = (rows: string) => ({ kind: "SALES" as const, fileName: "s.csv", content: `sku,date,qty,unit_price,discount,currency\n${rows}\n` });
    const bad = await imports.previewImport(s.access, file(`CSV-1,${today()},1,1000,2000,USDC\nCSV-1,${daysAgo(1)},1,,500,USDC\nCSV-1,${daysAgo(2)},1,abc,,USDC`));
    expect(bad.rows.map((r) => r.status)).toEqual(["ERROR", "ERROR", "ERROR"]);
    await imports.applyImport(s.access, file(`CSV-1,${today()},2,0.01,0.001,USDC\nCSV-1,${daysAgo(1)},5,,,`));
    expect(await s.revenue()).toMatchObject({ totals: [{ grossMinor: "20000", discountMinor: "1000", revenueMinor: "19000" }], quality: { linesWithoutPrice: 1, linesWithoutCost: 2 } });
  });
});

describe("stock value (moving weighted average cost)", () => {
  it("two purchases at different prices: 100 × 2 USDC + 50 × 3 USDC = 350 USDC", async () => {
    const s = await shop("Asia/Singapore");
    const p = await s.product();
    await s.move(p.id, "OPENING", 100, 200_000_000);
    const o = await order(s, p.id, 50, "3000000");
    // goods ordered but not received are not stock
    expect((await fin.inventoryValuation(s.access)).totals).toEqual([{ currency: "USDC", minor: "200000000" }]);
    await receiveGoods(s.access, o.id, { deliveryRef: "D-1", lines: [{ orderLineId: o.lineId, qtyGood: 50 }] });
    const v = await fin.inventoryValuation(s.access);
    expect(v).toMatchObject({ totals: [{ currency: "USDC", minor: "350000000" }], quality: { status: "COMPLETE", products: 1 } });
    expect(v.products[0]).toMatchObject({ onHand: 150, averageMinor: "2333333" });
    expect((await s.cost(p.id)).history.map((h) => [h.type, h.basis, h.averageMinor])).toEqual([["RECEIPT", "PURCHASE_ORDER", "2333333"], ["OPENING", "ENTERED", "2000000"]]);
    expect(await costs.reconcileCosts(s.access)).toEqual([]);
  });

  it("partial delivery, damaged, wrong and excess units: only good units received have a value", async () => {
    const s = await shop();
    const p = await s.product();
    const o = await order(s, p.id, 10, "5000");
    await receiveGoods(s.access, o.id, { deliveryRef: "D-1", lines: [{ orderLineId: o.lineId, qtyGood: 4, qtyDamaged: 2, qtyWrong: 1, qtyExcess: 3 }] });
    expect((await fin.inventoryValuation(s.access)).totals).toEqual([{ currency: "USDC", minor: "20000" }]);
    await receiveGoods(s.access, o.id, { deliveryRef: "D-2", lines: [{ orderLineId: o.lineId, qtyGood: 6 }] });
    expect((await fin.inventoryValuation(s.access)).totals).toEqual([{ currency: "USDC", minor: "50000" }]);
    expect(await fin.purchasesSummary(s.access, fin.resolvePeriod({ period: "today" }, VN))).toMatchObject({ totals: [{ currency: "USDC", minor: "50000" }], quality: { status: "COMPLETE", receipts: 2 } });
  });

  it("missing cost: counted as missing, never zero and never the selling price; a person can enter it", async () => {
    const s = await shop();
    const p = await s.product({ priceMinor: "10000", priceCurrency: "USDC" });
    await s.move(p.id, "OPENING", 24);
    expect(await fin.inventoryValuation(s.access)).toMatchObject({ totals: [], quality: { status: "INCOMPLETE", products: 1, productsWithoutCost: 1, unitsWithoutCost: 24 }, missing: [{ productId: p.id, gap: "COST_MISSING", valueMinor: null }] });
    await s.sell([{ productId: p.id, qty: 4 }]);
    expect(await s.revenue()).toMatchObject({ totals: [{ revenueMinor: "40000", cogsMinor: null, grossProfitMinor: null }], quality: { status: "COMPLETE", linesWithoutCost: 1 } });
    const body = { costMinor: "170000", perUnits: 24, currency: "USDC", reason: "from invoice 123" };
    const res = await costRoute.POST(post(`${s.store.id}/finance/costs/${p.id}`, body), ctx({ storeId: s.store.id, productId: p.id }));
    expect((await res.json()).data).toMatchObject({ qty: 20, valueMinor: "141667" });
    expect(await fin.inventoryValuation(s.access)).toMatchObject({ totals: [{ minor: "141667" }], quality: { status: "COMPLETE" }, missing: [] });
    // the sale before that keeps its unknown cost: history is not rewritten
    expect((await s.revenue()).totals[0]!.grossProfitMinor).toBeNull();
    expect(await getDb().auditEvent.count({ where: { storeId: s.store.id, action: "cost.set" } })).toBe(1);
    expect(await costs.reconcileCosts(s.access)).toEqual([]);
  });

  it("a cost change later does not change the cost of earlier sales", async () => {
    const s = await shop();
    const p = await s.product();
    await s.move(p.id, "OPENING", 10, 50_000);
    await s.sell([{ productId: p.id, qty: 2, unitPriceMinor: "9000", currency: "USDC" }], daysAgo(1));
    await s.move(p.id, "RECEIPT", 10, 200_000);
    await costs.setProductCost(s.access, p.id, { costMinor: "1", perUnits: 1, currency: "USDC", reason: "test change" });
    expect((await s.revenue()).totals).toMatchObject([{ cogsMinor: "10000", grossProfitMinor: "8000" }]);
  });

  it("stock bought in VND before USDC-only and in USDC now: not added, reported, and gross profit is left out", async () => {
    const s = await shop();
    const p = await s.product();
    // what the released version wrote for a VND receipt; the service itself no longer gets VND from any request
    await s.move(p.id, "RECEIPT", 10, 50_000, "VND" as never);
    await s.move(p.id, "RECEIPT", 10, 3_000_000);
    expect(await fin.inventoryValuation(s.access)).toMatchObject({ totals: [], missing: [{ gap: "MIXED_CURRENCY" }], quality: { status: "INCOMPLETE" } });
    expect((await fin.purchasesSummary(s.access, fin.resolvePeriod({}, VN))).totals).toEqual([{ currency: "USDC", minor: "3000000" }, { currency: "VND", minor: "50000" }]);
    const q = await s.product();
    await s.move(q.id, "OPENING", 5, 1_000_000);
    await s.sell([{ productId: q.id, qty: 1, unitPriceMinor: null }]);
    await legacySaleAmount(s.store.id, q.id, 30_000n);
    const g = await fin.grossProfitSummary(s.access, fin.resolvePeriod({}, VN));
    expect(g.totals.find((t) => t.currency === "VND")).toMatchObject({ revenueMinor: "30000", cogsMinor: null, grossProfitMinor: null });
    expect(g.quality).toMatchObject({ status: "INCOMPLETE", linesInOtherCurrency: 1 });
  });

  it("counts, shrinkage, returns to the supplier and corrections keep value and stock together", async () => {
    const s = await shop();
    const p = await s.product();
    await s.move(p.id, "OPENING", 10, 100_000);
    const count = async (n: number) => inv.recordCount(s.access, { productId: p.id, countedQty: n, expectedVersion: (await inv.getInventoryItem(s.access, p.id)).version });
    await count(8);
    await count(9);
    await s.move(p.id, "SHRINKAGE", 1);
    await s.move(p.id, "SUPPLIER_RETURN", 2);
    expect(await s.cost(p.id)).toMatchObject({ onHand: 6, valueMinor: "60000" });
    const wrong = await s.move(p.id, "RECEIPT", 6, 600_000);
    expect((await s.cost(p.id)).valueMinor).toBe("660000");
    await inv.correctMovement(s.access, wrong.id, "wrong product");
    expect(await s.cost(p.id)).toMatchObject({ onHand: 6, valueMinor: "60000", averageMinor: "10000" });
    await expectCode(s.move(p.id, "SALE", 7), "INSUFFICIENT_STOCK");
    expect(await costs.reconcileCosts(s.access)).toEqual([]);
    // a sale whose stock movement was reversed has no cost any more
    await s.sell([{ productId: p.id, qty: 1, unitPriceMinor: "15000", currency: "USDC" }]);
    const sale = await getDb().inventoryMovement.findFirstOrThrow({ where: { storeId: s.store.id, type: "SALE" } });
    await inv.correctMovement(s.access, sale.id, "not from this shelf");
    expect(await s.revenue()).toMatchObject({ totals: [{ revenueMinor: "15000", grossProfitMinor: null }], quality: { linesWithoutCost: 1 } });
  });

  it("an invoice brings its own cost; a fractional quantity is exact", async () => {
    const s = await shop();
    const p = await s.product({ sku: "COCA-330", name: "Coca-Cola lon 330ml", baseUnit: "lon", packSize: 24 });
    const d = await docs.uploadDocument(s.access, { bytes: makeTextPdf(SYNTHETIC_INVOICE_LINES), fileName: "a.pdf", source: "UPLOAD" });
    await drainJobs({ db: getDb(), storage: getStorage(), providers: [new PdfTextProvider()] });
    const read = await docs.getDocument(s.access, d.id);
    const line = { sourceIndex: null, rawName: "Coca", productId: p.id, unit: "thùng", unitsPerUnit: 24, lineTotalMinor: null, include: true };
    await docs.confirmDocument(s.access, d.id, { supplierName: "X", invoiceNumber: "HD-1", documentDate: null, currency: "USDC", totalMinor: null, shippingFeeMinor: null, lines: [{ ...line, qty: 1.5, unitCostMinor: "170001" }, { ...line, qty: 1, unitCostMinor: null, lineTotalMinor: "100000" }] }, read.draft!.version);
    expect(await s.cost(p.id)).toMatchObject({ onHand: 60, valueMinor: "355002", history: [{ basis: "INVOICE" }, { basis: "INVOICE" }] });
  });

  it("many writers at once: the value always matches the stock", async () => {
    const s = await shop();
    const p = await s.product();
    await s.move(p.id, "OPENING", 10, 100_003);
    const r = await Promise.allSettled([
      ...Array.from({ length: 8 }, () => s.move(p.id, "SHRINKAGE", 1)),
      ...Array.from({ length: 4 }, (_, i) => s.move(p.id, "RECEIPT", 2, 7_001 + i)),
      costs.setProductCost(s.access, p.id, { costMinor: "9000", perUnits: 1, currency: "USDC", reason: "concurrent" }),
    ]);
    expect(r.filter((x) => x.status === "rejected")).toEqual([]);
    expect((await s.cost(p.id)).onHand).toBe(10);
    expect(await costs.reconcileCosts(s.access)).toEqual([]);
    expect(await inv.reconcileStore(s.access)).toEqual([]);
  });

  it("cost changed by several people while goods arrive and are sold: one clear order, no lost or mixed figure", async () => {
    const s = await shop();
    const p = await s.product();
    await s.move(p.id, "OPENING", 100, 1_000_000);
    const set = (n: number) => costs.setProductCost(s.access, p.id, { costMinor: String(n), perUnits: 1, currency: "USDC", reason: `invoice ${n}` });
    const r = await Promise.allSettled([
      ...[11_000, 12_000, 13_000, 14_000, 15_000].map(set),
      ...Array.from({ length: 8 }, () => s.move(p.id, "SALE", 3)),
      ...Array.from({ length: 5 }, (_, i) => s.move(p.id, "RECEIPT", 4, 50_001 + i)),
      s.sell([{ productId: p.id, qty: 7, unitPriceMinor: "20000", currency: "USDC" }]),
    ]);
    expect(r.flatMap((x, i) => (x.status === "rejected" ? [`${i} ${x.reason.code} ${x.reason.message}`] : []))).toEqual([]);
    // replay the entries in their order: every step must follow from the one before it
    const entries = await getDb().inventoryCostEntry.findMany({ where: { productId: p.id }, orderBy: { seq: "asc" } });
    expect(entries.map((e) => e.seq)).toEqual(entries.map((_, i) => i + 1));
    expect(entries.filter((e) => e.movementId === null).map((e) => e.reason).sort()).toEqual([11, 12, 13, 14, 15].map((n) => `invoice ${n}000`));
    let [qty, value] = [0, 0n];
    for (const e of entries) {
      if (e.movementId === null) expect(e.valueAfter).toBe(BigInt(e.reason!.split(" ")[1]!) * BigInt(qty));
      if (e.basis === "AVERAGE") expect(e.valueDelta).toBe(-((value * BigInt(-e.qtyDelta) * 2n + BigInt(qty)) / (2n * BigInt(qty))));
      qty += e.qtyDelta;
      value += e.valueDelta!;
      expect([e.qtyAfter, e.valueAfter]).toEqual([qty, value]);
    }
    expect(qty).toBe(100 - 24 + 20 - 7);
    expect(await s.cost(p.id)).toMatchObject({ onHand: qty, valueMinor: value.toString() });
    // the day's sale keeps the cost of its own moment, whatever was entered after it
    const sale = entries.find((e) => e.qtyDelta === -7)!;
    expect((await s.revenue()).products).toMatchObject([{ revenueMinor: "140000", cogsMinor: (-sale.valueDelta!).toString() }]);
    expect(await getDb().auditEvent.count({ where: { storeId: s.store.id, action: "cost.set" } })).toBe(5);
    expect(await costs.reconcileCosts(s.access)).toEqual([]);
    expect(await inv.reconcileStore(s.access)).toEqual([]);
  });

  it("shelf price changed while sales are recorded: each sale has one whole price", async () => {
    const s = await shop();
    const products = await Promise.all(Array.from({ length: 12 }, () => s.product({ priceMinor: "10000", priceCurrency: "USDC" })));
    await Promise.all(products.map((p) => s.move(p.id, "OPENING", 10, 50_000)));
    const change = async (p: (typeof products)[number], priceMinor: string) => updateProduct(s.access, p.id, p.version, { priceMinor });
    const r = await Promise.allSettled(products.flatMap((p) => [
      change(p, "2500000"),
      s.sell([{ productId: p.id, qty: 2 }]),
      change(p, "30000"), // the same version: only one of the two changes can win
    ]));
    const lost = r.flatMap((x) => (x.status === "rejected" ? [(x.reason as { code?: string }).code] : []));
    expect(lost).toEqual(products.map(() => "VERSION_CONFLICT"));
    const amounts = await getDb().saleAmount.findMany({ where: { storeId: s.store.id } });
    expect(amounts).toHaveLength(products.length);
    for (const a of amounts) {
      expect(["USDC 10000", "USDC 30000", "USDC 2500000"]).toContain(`${a.currency} ${a.unitPriceMinor}`);
      expect(a.netMinor).toBe(a.unitPriceMinor! * 2n);
    }
    // later changes of the shelf price do not reach these sales
    const before = JSON.stringify((await s.revenue()).totals);
    await Promise.all(products.map(async (p) => updateProduct(s.access, p.id, p.version + 1, { priceMinor: "1", priceCurrency: "USDC" })));
    expect(JSON.stringify((await s.revenue()).totals)).toBe(before);
  });

  it("missing prices filled in by several people at once: every sale gets exactly one price", async () => {
    const s = await shop();
    const p = await s.product();
    for (let d = 1; d <= 8; d++) await s.sell([{ productId: p.id, qty: d }], daysAgo(d), false);
    const open = (await fin.missingAmounts(s.access, fin.resolvePeriod({ period: "30d" }, VN))).sales;
    const fill = (unit: string) => fin.fillMissingPrices(s.access, { productId: p.id, from: daysAgo(10), to: today(), unitPriceMinor: unit, currency: "USDC" });
    const r = await Promise.allSettled([
      ...["1000", "2000", "3000", "4000"].map(fill),
      ...open.slice(0, 3).map((o) => fin.setSaleAmount(s.access, { saleId: o.saleId, currency: "USDC", amountMinor: "9000", expectedRevision: 0 })),
    ]);
    for (const x of r) if (x.status === "rejected") expect(x.reason).toMatchObject({ code: "VERSION_CONFLICT" });
    await fill("5000"); // whoever was told to try again finds only what is still open
    const amounts = await getDb().saleAmount.findMany({ where: { storeId: s.store.id } });
    expect(amounts.map((a) => a.saleId).sort()).toEqual(open.map((o) => o.saleId).sort());
    expect(new Set(amounts.map((a) => a.revision))).toEqual(new Set([1]));
    expect(await s.revenue()).toMatchObject({ totals: [{ revenueMinor: amounts.reduce((n, a) => n + a.netMinor, 0n).toString() }], quality: { status: "COMPLETE" } });
  });

  it("dead stock, overstock and restocking cost come from the latest forecast", async () => {
    const s = await shop();
    const dead = await s.product({ name: "Dead", safetyStock: 0 });
    expect((await fin.inventoryValuation(s.access)).deadStock.status).toBe("NO_DATA");
    await s.move(dead.id, "OPENING", 10, 90_000);
    for (let d = 1; d <= 35; d++) await s.sell([{ productId: dead.id, qty: 0 }], daysAgo(d), false);
    await fc.requestForecastRun(s.access);
    await drainForecastJobs({ db: getDb() }, 200);
    expect(await fin.deadStockValue(s.access)).toMatchObject({ totals: [{ currency: "USDC", minor: "90000" }], products: 1, status: "COMPLETE" });
    expect(await fin.restockingCost(s.access)).toMatchObject({ estimate: true, totals: [], quality: { status: "COMPLETE", products: 0 } });
    // below its safety stock and never bought at a recorded price: an order is suggested, its cost is not known
    const low = await s.product({ name: "Low", safetyStock: 50, estimatedDailySales: "2" });
    await s.move(low.id, "OPENING", 5, 5_000);
    await fc.requestForecastRun(s.access);
    await drainForecastJobs({ db: getDb() }, 200);
    expect(await fin.restockingCost(s.access)).toMatchObject({ totals: [], quality: { status: "INCOMPLETE", products: 1, productsWithoutCost: 1 } });
  });
});

describe("stores with history from before this feature", () => {
  it("purchases with a recorded price are worked out, the rest stays unknown, and nothing old is changed", async () => {
    const s = await shop();
    const [bought, typed] = [await s.product(), await s.product()];
    const o = await order(s, bought.id, 10, "5000");
    const db = getDb();
    // what the previous release wrote: movements and sales without costs or prices
    const receipt = await db.receipt.create({ data: { storeId: s.store.id, orderId: o.id, deliveryRef: "OLD-1", receivedBy: s.owner.userId } });
    await db.receiptLine.create({ data: { storeId: s.store.id, receiptId: receipt.id, orderLineId: o.lineId, productId: bought.id, qtyGood: 10 } });
    await db.$transaction(async (tx) => {
      const old = (productId: string, type: "RECEIPT" | "OPENING" | "SALE", delta: number, sourceType: "PURCHASE" | "MANUAL", sourceId: string) =>
        inv.applyMovement(tx, { storeId: s.store.id, productId, type, delta, sourceType, sourceId, actorId: s.owner.userId });
      await old(bought.id, "RECEIPT", 10, "PURCHASE", receipt.id);
      await old(bought.id, "SALE", -4, "MANUAL", "old-batch");
      await old(typed.id, "OPENING", 7, "MANUAL", randomUUID());
    });
    await db.dailySale.create({ data: { storeId: s.store.id, productId: bought.id, date: new Date(`${daysAgo(1)}T00:00:00Z`), qty: 4, source: "MANUAL", provenance: "manual:old-batch" } });
    const before = JSON.stringify([await db.inventoryMovement.findMany({ where: { storeId: s.store.id }, orderBy: { id: "asc" } }), await db.dailySale.findMany({ where: { storeId: s.store.id } })]);

    expect((await fin.inventoryValuation(s.access)).quality).toMatchObject({ status: "INCOMPLETE", productsWithoutCost: 2, productsToSync: 2 });
    expect(await costs.syncStoreCosts(s.access)).toEqual({ products: 2, left: 0 });
    expect(await costs.syncStoreCosts(s.access)).toEqual({ products: 0, left: 0 });
    expect(await fin.inventoryValuation(s.access)).toMatchObject({ totals: [{ currency: "USDC", minor: "30000" }], quality: { productsWithoutCost: 1, productsToSync: 0 }, missing: [{ productId: typed.id }] });
    expect(await s.revenue()).toMatchObject({ totals: [], quality: { status: "INCOMPLETE", linesWithoutPrice: 1, linesWithoutCost: 0 } });
    // once a person gives the old sale its price, revenue and gross profit are complete
    await fin.fillMissingPrices(s.access, { productId: bought.id, from: daysAgo(3), to: today(), unitPriceMinor: "8000", currency: "USDC" });
    expect((await s.revenue()).totals).toMatchObject([{ revenueMinor: "32000", cogsMinor: "20000", grossProfitMinor: "12000" }]);
    expect(JSON.stringify([await db.inventoryMovement.findMany({ where: { storeId: s.store.id }, orderBy: { id: "asc" } }), await db.dailySale.findMany({ where: { storeId: s.store.id } })])).toBe(before);
    expect(await costs.reconcileCosts(s.access)).toEqual([]);
  });

  it("a movement written by the previous release in between is caught up by the next one", async () => {
    const s = await shop();
    const p = await s.product();
    await s.move(p.id, "OPENING", 10, 10_000);
    await getDb().$transaction((tx) => inv.applyMovement(tx, { storeId: s.store.id, productId: p.id, type: "SALE", delta: -5, sourceType: "MANUAL", sourceId: randomUUID(), actorId: null }));
    await s.move(p.id, "SHRINKAGE", 1);
    expect(await s.cost(p.id)).toMatchObject({ onHand: 4, valueMinor: "4000" });
    expect(await costs.reconcileCosts(s.access)).toEqual([]);
  });
});

describe("who may see and change it", () => {
  it("another store's data looks like it does not exist", async () => {
    const mine = await shop();
    const theirs = await shop();
    const p = await theirs.product();
    await theirs.move(p.id, "OPENING", 5, 5_000);
    await theirs.sell([{ productId: p.id, qty: 1 }], daysAgo(1), false);
    const sale = await getDb().dailySale.findFirstOrThrow({ where: { storeId: theirs.store.id } });
    await expectCode(fin.productCostSummary(mine.access, p.id), "NOT_FOUND");
    await expectCode(costs.setProductCost(mine.access, p.id, { costMinor: "1", perUnits: 1, currency: "USDC", reason: "test" }), "NOT_FOUND");
    await expectCode(fin.setSaleAmount(mine.access, { saleId: sale.id, currency: "USDC", amountMinor: "1", expectedRevision: 0 }), "NOT_FOUND");
    await expectCode(fin.fillMissingPrices(mine.access, { productId: p.id, from: today(), to: today(), unitPriceMinor: "1", currency: "USDC" }), "NOT_FOUND");
    expect((await mine.revenue()).quality.status).toBe("NO_DATA");
    expect((await fin.inventoryValuation(mine.access)).quality.products).toBe(0);
    session.actor = mine.owner;
    expect((await revenueRoute.GET(get(`${theirs.store.id}/finance/revenue`), ctx({ storeId: theirs.store.id }))).status).toBe(404);
  });

  it("staff and viewers get 403, managers may read and correct", async () => {
    const s = await shop();
    for (const [role, status] of [["STAFF", 403], ["VIEWER", 403], ["MANAGER", 200]] as const) {
      session.actor = await addMemberDirect(s.store.id, role);
      expect((await valueRoute.GET(get(`${s.store.id}/finance/inventory-value`), ctx({ storeId: s.store.id }))).status, role).toBe(status);
      expect((await revenueRoute.GET(get(`${s.store.id}/finance/revenue?period=7d`), ctx({ storeId: s.store.id }))).status, role).toBe(status);
    }
    expect((await revenueRoute.GET(get(`${s.store.id}/finance/revenue?from=2026-13-01&to=2026-01-01`), ctx({ storeId: s.store.id }))).status).toBe(422);
  });

  it("every place that moves stock also records its cost", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL("../lib/server/services/", import.meta.url).pathname;
    for (const f of readdirSync(dir)) {
      const src = readFileSync(dir + f, "utf8");
      if (/\bapplyMovement\(tx/.test(src)) expect(/\brecordCosts\(tx/.test(src), f).toBe(true);
    }
  });
});
