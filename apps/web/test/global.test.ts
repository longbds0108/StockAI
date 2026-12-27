import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { applyImport, previewImport } from "@/lib/server/services/imports";
import { approveOrder, createOrder, getOrder, submitOrder } from "@/lib/server/services/orders";
import { createProduct, updateProduct } from "@/lib/server/services/products";
import { compareQuotes, confirmQuote, createQuote, getQuote } from "@/lib/server/services/quotes";
import { updateStoreSchema } from "@stockai/shared";
import { createStore, listMyStores, updateStore } from "@/lib/server/services/stores";
import { createSupplierLink, viewSupplierLink } from "@/lib/server/services/supplier-links";
import { createSupplier, updateSupplier, upsertCatalogPrice } from "@/lib/server/services/suppliers";
import { expectCode, makeStore, makeUser, productInput } from "./factories";

const future = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
async function globalStore(over: Record<string, unknown> = {}) {
  const owner = await makeUser("owner");
  const store = await createStore(owner, { name: "Global shop", category: "GROCERY", ...over });
  const access = await requireStoreAccess(owner, store.id, "store.update");
  return { owner, store, access };
}
async function quoteOf(access: Awaited<ReturnType<typeof requireStoreAccess>>, supplierId: string, productId: string, unitPriceMinor: string, over: { shipping?: string; leadDays?: number; moqUnits?: number } = {}) {
  const q = await createQuote(access, { supplierId, expiresAt: future(30), shippingFeeMinor: over.shipping ?? "0", lines: [{ productId, unitPriceMinor, moqUnits: over.moqUnits ?? 1, leadDays: over.leadDays ?? 2 }] });
  await confirmQuote(access, q.id, 1);
  return q.id;
}
/** A store as the released version left it: VND, with a price and a confirmed quote in VND. */
async function legacyVndStore() {
  const { store, owner } = await makeStore();
  const db = getDb();
  await db.store.update({ where: { id: store.id }, data: { currency: "VND", locale: "vi-VN", country: "VN" } });
  const access = await requireStoreAccess(owner, store.id, "store.update");
  const p = await createProduct(access, productInput());
  await db.product.update({ where: { id: p.id }, data: { priceMinor: 10_000n, priceCurrency: "VND" } });
  const s = await createSupplier(access, { name: "NCC cũ", phone: "0900000001" });
  const quote = await db.quote.create({ data: { storeId: store.id, supplierId: s.id, currency: "VND", shippingFeeMinor: 20_000n, expiresAt: new Date(future(30)), status: "DRAFT", createdBy: owner.userId, lines: { create: [{ productId: p.id, unitPriceMinor: 6_000n, moqUnits: 1, leadDays: 2 }] } } as never });
  return { store, owner, access, product: p, supplier: s, quoteId: quote.id };
}

describe("stores", () => {
  it("a new store counts in USDC and starts in English, wherever it is", async () => {
    expect((await globalStore()).store).toMatchObject({ currency: "USDC", locale: "en", timezone: "UTC", country: null });
    expect((await globalStore({ country: "VN" })).store).toMatchObject({ currency: "USDC", country: "VN", timezone: "Asia/Ho_Chi_Minh" });
    expect((await globalStore({ country: "VN", locale: "vi-VN", timezone: "Asia/Tokyo" })).store).toMatchObject({ currency: "USDC", locale: "vi-VN", timezone: "Asia/Tokyo" });
  });

  it("settings refuse another currency", () => {
    expect(updateStoreSchema.safeParse({ currency: "VND" }).success).toBe(false);
    expect(updateStoreSchema.safeParse({ currency: "USDC", timezone: "Asia/Tokyo" }).success).toBe(true);
  });

  it("moving an older VND store to USDC rewrites no recorded amount", async () => {
    const { access, owner, product, store } = await legacyVndStore();
    await updateStore(access, { currency: "USDC", country: "SG", locale: "en-SG", timezone: "Asia/Singapore" });
    expect((await listMyStores(owner))[0]).toMatchObject({ currency: "USDC", country: "SG" });
    const row = () => getDb().product.findUniqueOrThrow({ where: { id: product.id } });
    expect(await row()).toMatchObject({ storeId: store.id, priceMinor: 10000n, priceCurrency: "VND" });
    // an unrelated edit does not touch the price either; a new price is in USDC
    await updateProduct(access, product.id, product.version, { name: "Renamed" });
    expect(await row()).toMatchObject({ priceMinor: 10000n, priceCurrency: "VND" });
    expect(await updateProduct(access, product.id, product.version + 1, { priceMinor: "1250000" })).toMatchObject({ priceMinor: "1250000", priceCurrency: "USDC" });
  });
});

describe("prices, quotes and orders in USDC", () => {
  it("another currency is refused everywhere a new amount is written", async () => {
    const { access } = await globalStore();
    const p = await createProduct(access, productInput({ priceMinor: "1250000" }));
    expect(p).toMatchObject({ priceMinor: "1250000", priceCurrency: "USDC" });
    const s = await createSupplier(access, { name: "S" });
    for (const currency of ["VND", "EUR", "BTC"]) {
      await expectCode(createQuote(access, { supplierId: s.id, expiresAt: future(5), currency, lines: [{ productId: p.id, unitPriceMinor: 1, leadDays: 1 }] }), "USDC_ONLY");
      await expectCode(upsertCatalogPrice(access, s.id, { productId: p.id, currency, unitPriceMinor: "150", leadDays: 10 }), "USDC_ONLY");
    }
    expect(await getDb().quote.count({ where: { storeId: access.storeId } })).toBe(0);
  });

  it("an order settles for exactly its own total; the supplier reads it in their language", async () => {
    const { access } = await globalStore();
    const p = await createProduct(access, productInput());
    const s = await createSupplier(access, { name: "Osaka Foods", country: "JP", language: "en", incoterm: "FOB", email: "sales@example.test", preferredChannel: "EMAIL" });
    const quoteId = await quoteOf(access, s.id, p.id, "1250000");
    await expect(getDb().quote.update({ where: { id: quoteId }, data: { currency: "USD" } })).rejects.toThrow();
    const draft = await createOrder(access, { supplierId: s.id, quoteId, lines: [{ productId: p.id, qtyOrdered: 3 }] });
    await submitOrder(access, draft.id, draft.version);
    const pending = await getOrder(access, draft.id);
    await approveOrder(access, draft.id, { revision: pending.revision, approvedHash: pending.contentHash });
    const o = await getOrder(access, draft.id);
    expect(o).toMatchObject({ currency: "USDC", totalMinor: "3750000", settlement: { currency: "USDC", chainId: 5042002, exact: true, minor: "3750000" } });
    await expect(getDb().purchaseOrder.update({ where: { id: o.id }, data: { currency: "VND" } })).rejects.toThrow();
    const link = await createSupplierLink(access, o.id, {});
    expect(link.zaloText).toContain("Hello Osaka Foods");
    expect(link.zaloText).toContain("3.75");
    const view = await viewSupplierLink(link.url.split("#").pop()!);
    expect(view.order).toMatchObject({ currency: "USDC", totalMinor: "3750000" });
    expect(view.region.language).toBe("en");
  });

  it("an old VND quote stays readable and is never compared with, or ordered as, USDC", async () => {
    const { access, supplier, product, quoteId } = await legacyVndStore();
    expect(await getQuote(access, quoteId)).toMatchObject({ currency: "VND", shippingFeeMinor: "20000" });
    await expectCode(confirmQuote(access, quoteId, 1), "USDC_ONLY");
    await getDb().quote.update({ where: { id: quoteId }, data: { status: "CONFIRMED" } });
    expect((await compareQuotes(access, [product.id], 5))[0]?.candidates ?? []).toEqual([]);
    await expectCode(createOrder(access, { supplierId: supplier.id, quoteId, lines: [{ productId: product.id, qtyOrdered: 3 }] }), "USDC_ONLY");
  });

  it("supplier details are checked", async () => {
    const { access } = await globalStore();
    for (const bad of [{ country: "XX" }, { language: "xx" }, { incoterm: "ABC" }, { email: "nope" }]) await expectCode(createSupplier(access, { name: `S-${randomUUID()}`, ...bad }), "VALIDATION_FAILED");
    const s = await createSupplier(access, { name: "S", country: "DE" });
    expect(await updateSupplier(access, s.id, { phone: "+49 30 1234567" }, s.version)).toMatchObject({ country: "DE", phone: "+49 30 1234567" });
  });
});

describe("comparing quotes", () => {
  it("ranks by the score of total cost and delivery time, with the parts shown", async () => {
    const { access } = await globalStore();
    const p = await createProduct(access, productInput());
    const [cheap, fast, dear] = [await createSupplier(access, { name: "Cheap" }), await createSupplier(access, { name: "Fast" }), await createSupplier(access, { name: "Dear" })];
    await quoteOf(access, cheap.id, p.id, "1000000", { leadDays: 4 });
    await quoteOf(access, fast.id, p.id, "1100000", { leadDays: 1 });
    await quoteOf(access, dear.id, p.id, "1000000", { leadDays: 4, shipping: "90000000" });
    const [r] = await compareQuotes(access, [p.id], 10);
    expect(r!.candidates.map((c) => [c.supplierName, c.landedTotalMinor, c.rank])).toEqual([["Fast", "11000000", 1], ["Cheap", "10000000", 2], ["Dear", "100000000", 3]]);
    // no finished orders: reliability is unknown, so only cost and time count
    expect(r!.candidates.every((c) => c.score.partial && c.score.reliability === null)).toBe(true);
    expect(r!.best).toBe(r!.candidates[0]!.quoteLineId);
  });
});

describe("CSV import in the store's currency and language", () => {
  it("reads USDC prices and refuses other currencies and unclear figures, in English", async () => {
    const { access, store } = await globalStore({ country: "US" });
    const csv = (rows: string[]) => ["sku,name,base_unit,price,price_currency", ...rows].join("\n");
    const good = { kind: "PRODUCTS" as const, fileName: "a.csv", content: csv(["A,A,can,1.25,", "B,B,can,\"1,250.5\",USDC", "D,D,can,,"]) };
    await applyImport(access, good);
    const got = await getDb().product.findMany({ where: { storeId: store.id }, orderBy: { sku: "asc" }, select: { priceMinor: true, priceCurrency: true } });
    expect(got).toEqual([{ priceMinor: 1_250_000n, priceCurrency: "USDC" }, { priceMinor: 1_250_500_000n, priceCurrency: "USDC" }, { priceMinor: null, priceCurrency: "USDC" }]);
    const bad = await previewImport(access, { ...good, content: csv(["E,E,can,1.234567890,", "F,F,can,5,BTC", "G,G,can,12500,VND"]) });
    expect(bad.rows.map((r) => r.status)).toEqual(["ERROR", "ERROR", "ERROR"]);
    expect(bad.rows[0]!.messages[0]).toBe("Selling price (price) is not a valid amount in USDC");
    expect(bad.rows[2]!.messages[0]).toContain("USDC");
  });
  it("a price two people would read differently is refused", async () => {
    const { store, owner } = await makeStore("VN", { locale: "vi-VN" });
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
