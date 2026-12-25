import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { fetchAndStoreRates, loadRates, setProvidersForTests, STALE_AFTER_MS, UNUSABLE_AFTER_MS } from "@/lib/server/fx/engine";
import { type ExchangeRateProvider, mockProvider } from "@/lib/server/fx/providers";
import { disabledStablecoinSwap } from "@/lib/server/fx/stablefx";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { applyImport, previewImport } from "@/lib/server/services/imports";
import { approveOrder, createOrder, getOrder, submitOrder } from "@/lib/server/services/orders";
import { createProduct, updateProduct } from "@/lib/server/services/products";
import { compareQuotes, confirmQuote, createQuote, getQuote } from "@/lib/server/services/quotes";
import { createStore, listMyStores, updateStore } from "@/lib/server/services/stores";
import { createSupplierLink, viewSupplierLink } from "@/lib/server/services/supplier-links";
import { createSupplier, updateSupplier, upsertCatalogPrice } from "@/lib/server/services/suppliers";
import { expectCode, makeStore, makeUser, productInput } from "./factories";

const future = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const HOUR = 3_600_000;

beforeEach(async () => {
  setProvidersForTests([mockProvider]);
  await getDb().$executeRawUnsafe("TRUNCATE exchange_rates");
});
afterAll(() => setProvidersForTests(null));

async function globalStore(over: Record<string, unknown> = {}) {
  const owner = await makeUser("owner");
  const store = await createStore(owner, { name: "Global shop", category: "GROCERY", ...over });
  const access = await requireStoreAccess(owner, store.id, "store.update");
  return { owner, store, access };
}
async function quoteOf(access: Awaited<ReturnType<typeof requireStoreAccess>>, supplierId: string, productId: string, currency: string, unitPriceMinor: string) {
  const q = await createQuote(access, { supplierId, expiresAt: future(30), currency, shippingFeeMinor: "0", lines: [{ productId, unitPriceMinor, moqUnits: 1, leadDays: 2 }] });
  await confirmQuote(access, q.id, 1);
  return q.id;
}

describe("stores", () => {
  it("a new store is USDC and English; a VND store keeps everything", async () => {
    const { store } = await globalStore();
    expect(store).toMatchObject({ currency: "USDC", locale: "en", timezone: "UTC", country: null });
    const { store: vn } = await makeStore();
    expect(vn).toMatchObject({ currency: "VND", locale: "vi-VN", timezone: "Asia/Ho_Chi_Minh", country: "VN" });
  });

  it("changing the store currency rewrites no recorded amount", async () => {
    const { store, owner } = await makeStore();
    const access = await requireStoreAccess(owner, store.id, "store.update");
    const p = await createProduct(access, productInput({ priceVnd: "10000" }));
    await updateStore(access, { currency: "USDC", country: "SG", locale: "en-SG", timezone: "Asia/Singapore" });
    expect((await listMyStores(owner))[0]).toMatchObject({ currency: "USDC", country: "SG" });
    expect(await getDb().product.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ priceMinor: 10000n, priceCurrency: "VND" });
    // an unrelated edit does not touch the price either
    const e = await updateProduct(access, p.id, p.version, { name: "Renamed" });
    expect(e).toMatchObject({ priceMinor: "10000", priceCurrency: "VND", priceVnd: "10000" });
  });
});

describe("prices and quotes in the original currency", () => {
  it("an amount that is not VND never appears under an old Vnd key", async () => {
    const { access } = await globalStore();
    const p = await createProduct(access, productInput({ priceMinor: "1250000" }));
    expect(p).toMatchObject({ priceMinor: "1250000", priceCurrency: "USDC", priceVnd: null });
  });

  it("quote, order and approval stay in the supplier's currency; the database refuses a change", async () => {
    await fetchAndStoreRates();
    const { access } = await globalStore();
    const p = await createProduct(access, productInput());
    const s = await createSupplier(access, { name: "Osaka Foods", country: "JP", currency: "JPY", language: "en", incoterm: "FOB", email: "sales@example.test", preferredChannel: "EMAIL" });
    await upsertCatalogPrice(access, s.id, { productId: p.id, unitPriceMinor: "150", leadDays: 10 });
    const quoteId = await quoteOf(access, s.id, p.id, "JPY", "150");
    expect(await getQuote(access, quoteId)).toMatchObject({ currency: "JPY", shippingFeeVnd: null });
    await expect(getDb().quote.update({ where: { id: quoteId }, data: { currency: "USD" } })).rejects.toThrow();

    const created = await createOrder(access, { supplierId: s.id, quoteId, lines: [{ productId: p.id, qtyOrdered: 4 }] });
    const draft = await getOrder(access, created.id);
    const sent = await submitOrder(access, draft.id, draft.version);
    void sent;
    const pending = await getOrder(access, draft.id);
    await approveOrder(access, draft.id, { revision: pending.revision, approvedHash: pending.contentHash });
    const o = await getOrder(access, draft.id);
    expect(o).toMatchObject({ currency: "JPY", totalMinor: "600", totalVnd: null, settlement: { currency: "USDC", chainId: 5042002, exact: false, reason: "QUOTE_NOT_IN_USDC" } });
    // 600 JPY at 160 JPY per USD = 3.75 USDC, kept with its rate and marked as invented (mock provider)
    expect(o.fxSnapshots.map((x) => x.event)).toEqual(["SUBMITTED", "APPROVED"]);
    expect(o.fxSnapshots[1]).toMatchObject({ fromCurrency: "JPY", toCurrency: "USDC", fromMinor: "600", toMinor: "3750000", assumesPeg: true, synthetic: true });
    await expect(getDb().purchaseOrder.update({ where: { id: o.id }, data: { currency: "USD" } })).rejects.toThrow();
    const snap = await getDb().fxSnapshot.findFirstOrThrow({ where: { subjectId: o.id } });
    await expect(getDb().fxSnapshot.update({ where: { id: snap.id }, data: { toMinor: 1n } })).rejects.toThrow(/append-only/);

    const link = await createSupplierLink(access, o.id, {});
    expect(link.zaloText).toContain("Hello Osaka Foods");
    expect(link.zaloText).toContain("¥600");
    const view = await viewSupplierLink(link.url.split("#").pop()!);
    expect(view.order).toMatchObject({ currency: "JPY", totalMinor: "600", totalVnd: null });
    expect(view.region.language).toBe("en");
  });

  it("an order quoted in USDC settles for exactly its own total", async () => {
    const { access } = await globalStore();
    const p = await createProduct(access, productInput());
    const s = await createSupplier(access, { name: "S" });
    const quoteId = await quoteOf(access, s.id, p.id, "USDC", "1250000");
    const o = await getOrder(access, (await createOrder(access, { supplierId: s.id, quoteId, lines: [{ productId: p.id, qtyOrdered: 3 }] })).id);
    expect(o.settlement).toEqual({ currency: "USDC", chainId: 5042002, exact: true, minor: "3750000" });
  });

  it("old …Vnd keys mean VND, and are refused in a quote of another currency", async () => {
    const { access } = await globalStore();
    const p = await createProduct(access, productInput());
    const s = await createSupplier(access, { name: "S" });
    const q = await createQuote(access, { supplierId: s.id, expiresAt: future(5), shippingFeeVnd: 0, lines: [{ productId: p.id, unitPriceVnd: 10000, leadDays: 1 }] });
    expect(q.currency).toBe("VND");
    await expectCode(createQuote(access, { supplierId: s.id, expiresAt: future(5), currency: "EUR", lines: [{ productId: p.id, unitPriceVnd: 10000, leadDays: 1 }] }), "VALIDATION_FAILED");
    await expectCode(createQuote(access, { supplierId: s.id, expiresAt: future(5), currency: "BTC", lines: [{ productId: p.id, unitPriceMinor: 1, leadDays: 1 }] }), "VALIDATION_FAILED");
  });

  it("supplier details are checked", async () => {
    const { access } = await globalStore();
    for (const bad of [{ country: "XX" }, { currency: "BTC" }, { language: "xx" }, { incoterm: "ABC" }, { email: "nope" }]) await expectCode(createSupplier(access, { name: `S-${randomUUID()}`, ...bad }), "VALIDATION_FAILED");
    const s = await createSupplier(access, { name: "S", country: "DE", currency: "EUR" });
    expect(await updateSupplier(access, s.id, { phone: "+49 30 1234567" }, s.version)).toMatchObject({ country: "DE", currency: "EUR", phone: "+49 30 1234567" });
  });
});

describe("comparing quotes in several currencies", () => {
  async function mixed() {
    const { access, store } = await globalStore();
    const p = await createProduct(access, productInput());
    const vn = await createSupplier(access, { name: "VN" });
    const eu = await createSupplier(access, { name: "EU" });
    await quoteOf(access, vn.id, p.id, "VND", "30000"); // 1.20 USD
    await quoteOf(access, eu.id, p.id, "EUR", "90"); // 1.00 USD
    return { access, store, p };
  }
  it("ranks by an estimate, says so, and keeps the original amounts", async () => {
    await fetchAndStoreRates();
    const { access, p } = await mixed();
    const [r] = await compareQuotes(access, [p.id], 10);
    expect(r).toMatchObject({ comparison: "ESTIMATED" });
    expect(r!.candidates.map((c) => [c.supplierName, c.currency, c.landedTotalMinor, c.comparableMinor])).toEqual([["EU", "EUR", "900", "10000000"], ["VN", "VND", "300000", "12000000"]]);
    expect(r!.best).toBe(r!.candidates[0]!.quoteLineId);
    expect(r!.candidates[0]!.estimate).toMatchObject({ currency: "USDC", assumesPeg: true, synthetic: true });
  });
  it("suggests nothing when there is no usable rate", async () => {
    const { access, p } = await mixed();
    const [r] = await compareQuotes(access, [p.id], 10);
    expect(r).toMatchObject({ comparison: "NOT_COMPARABLE", best: null });
    expect(r!.candidates.every((c) => c.estimate === null)).toBe(true);
  });
});

describe("exchange rate engine", () => {
  const provider = (id: string, rates: Record<string, string>, asOf: Date): ExchangeRateProvider => ({ id, synthetic: false, latest: async (q) => q.flatMap((c) => (rates[c] ? [{ quote: c, rate: rates[c], asOf }] : [])) });
  const broken: ExchangeRateProvider = { id: "broken", synthetic: false, latest: async () => { throw new Error("down"); } };
  const all = { VND: "26000", EUR: "0.85", SGD: "1.28", THB: "31", JPY: "156" };

  it("falls through to the next provider and fills only what is missing", async () => {
    setProvidersForTests([broken, provider("a", { VND: "26000", EUR: "0.85" }, new Date()), provider("b", all, new Date())]);
    expect(await fetchAndStoreRates()).toEqual({ stored: 5, missing: [] });
    const by = Object.fromEntries((await getDb().exchangeRate.findMany()).map((r) => [r.quote, r.provider]));
    expect(by).toEqual({ VND: "a", EUR: "a", SGD: "b", THB: "b", JPY: "b" });
  });

  it("keeps history, uses the newest rate, and stores the same rate once", async () => {
    const yesterday = new Date(Date.now() - 24 * HOUR);
    const today = new Date();
    setProvidersForTests([provider("a", all, yesterday)]);
    await fetchAndStoreRates();
    await fetchAndStoreRates();
    setProvidersForTests([provider("a", { ...all, VND: "26100" }, today)]);
    await fetchAndStoreRates();
    expect(await getDb().exchangeRate.count({ where: { quote: "VND" } })).toBe(2);
    expect((await loadRates()).convert(1_000_000n, "USDC", "VND")).toMatchObject({ toMinor: 26100n, assumesPeg: true, stale: false });
    await expect(getDb().exchangeRate.updateMany({ data: { rate: "1" } })).rejects.toThrow(/append-only/);
  });

  it("refuses a rate that jumps by more than a quarter", async () => {
    setProvidersForTests([provider("a", all, new Date(Date.now() - 24 * HOUR))]);
    await fetchAndStoreRates();
    setProvidersForTests([provider("a", { ...all, VND: "2600" }, new Date())]);
    expect((await fetchAndStoreRates()).missing).toEqual(["VND"]);
    expect((await loadRates()).convert(100n, "USD", "VND")!.toMinor).toBe(26000n);
  });

  it("marks an old rate, then stops using it", async () => {
    setProvidersForTests([provider("a", all, new Date())]);
    await fetchAndStoreRates();
    const at = (ms: number) => loadRates(getDb(), Date.now() + ms).then((r) => r.convert(100n, "EUR", "JPY"));
    expect(await at(0)).toMatchObject({ stale: false, assumesPeg: false });
    expect(await at(STALE_AFTER_MS + HOUR)).toMatchObject({ stale: true });
    expect(await at(UNUSABLE_AFTER_MS + HOUR)).toBeNull();
  });

  it("StableFX stays off: no quote and no trade", async () => {
    expect(disabledStablecoinSwap.enabled).toBe(false);
    await expect(disabledStablecoinSwap.quote({ from: "USDC", to: "EURC", fromMinor: 1n } as never)).rejects.toBeDefined();
  });
});

describe("CSV import in the store's currency and language", () => {
  it("reads prices with their currency and refuses ambiguous ones, in English", async () => {
    const { access, store } = await globalStore({ country: "US" });
    const csv = (rows: string[]) => ["sku,name,base_unit,price,price_currency", ...rows].join("\n");
    const good = { kind: "PRODUCTS" as const, fileName: "a.csv", content: csv(["A,A,can,1.25,", "B,B,can,12.50,EUR", "C,C,can,\"1,250\",JPY", "D,D,can,,"]) };
    await applyImport(access, good);
    const got = await getDb().product.findMany({ where: { storeId: store.id }, orderBy: { sku: "asc" }, select: { priceMinor: true, priceCurrency: true } });
    expect(got).toEqual([
      { priceMinor: 1_250_000n, priceCurrency: "USDC" }, { priceMinor: 1250n, priceCurrency: "EUR" }, { priceMinor: 1250n, priceCurrency: "JPY" }, { priceMinor: null, priceCurrency: "USDC" },
    ]);
    const bad = await previewImport(access, { ...good, content: csv(["E,E,can,1.234567890,", "F,F,can,5,BTC", "G,G,can,12.5,JPY"]) });
    expect(bad.rows.map((r) => r.messages[0])).toEqual([
      "Selling price (price) is not a valid amount in USDC", "Currency BTC is not supported", "Selling price (price) is not a valid amount in JPY",
    ]);
  });
  it("a price two people would read differently is refused", async () => {
    const { store, owner } = await makeStore();
    const access = await requireStoreAccess(owner, store.id, "import.run");
    const r = await previewImport(access, { kind: "PRODUCTS", fileName: "a.csv", content: "sku,name,base_unit,price,price_currency\nA,A,lon,1.250,USDC" });
    expect(r.rows[0]).toMatchObject({ status: "ERROR", messages: ["Giá bán (price) có thể đọc theo hai cách. Hãy ghi dạng 1250.00"] });
  });
  it("sales dates of a US store are month first", async () => {
    const { access } = await globalStore({ country: "US" });
    await createProduct(access, productInput({ sku: "S1" }));
    const r = await previewImport(access, { kind: "SALES", fileName: "s.csv", content: "sku,date,qty\nS1,02/03/2026,5" });
    expect(r.rows[0]!.label).toContain("2026-02-03");
  });
});
