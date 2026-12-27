import { AppError, languageOf } from "@stockai/shared";
import { makeTextPdf } from "@stockai/documents/fixtures";
import { addDays, localToday } from "@stockai/forecast";
import type { Actor } from "../auth/actor";
import { getDb } from "../db";
import { getEnv } from "../env";
import { requireStoreAccess, type StoreAccess } from "../permissions/access";
import { hitRateLimit } from "../rate-limit";
import { setBudget } from "./budget";
import { requestForecastRun } from "./forecast";
import { recordMovement } from "./inventory";
import { createProduct } from "./products";
import { confirmQuote, createQuote, getQuote } from "./quotes";
import { recordDailySales } from "./sales";
import { createStore } from "./stores";
import { createSupplier } from "./suppliers";

/**
 * A sample store for trying StockAI: SYNTHETIC products, sales, suppliers and prices, in a store of its own that says so
 * on every page. It is made only when a person asks for it and goes through the same services as real data. It creates no
 * order, no wallet and no transaction. Prices are tiny so that a sample order fits the test vault's limit per order.
 */
const DAYS = 21;
const usdc = (v: number) => BigInt(Math.round(v * 1_000_000)).toString();
type Row = { sku: string; vi: string; en: string; unit: [string, string]; pack: number; sells: number; left: number; price: number; cost: number };
const GOODS: Row[] = [
  { sku: "DEMO-COLA", vi: "Coca-Cola lon 330ml", en: "Cola can 330ml", unit: ["lon", "can"], pack: 24, sells: 8, left: 10, price: 0.012, cost: 0.008 },
  { sku: "DEMO-NOODLE", vi: "Mì Hảo Hảo tôm chua cay", en: "Instant noodles, shrimp", unit: ["gói", "pack"], pack: 30, sells: 10, left: 14, price: 0.006, cost: 0.004 },
  { sku: "DEMO-WATER", vi: "Nước suối Aquafina 500ml", en: "Mineral water 500ml", unit: ["chai", "bottle"], pack: 24, sells: 9, left: 0, price: 0.005, cost: 0.003 },
  { sku: "DEMO-MILK", vi: "Sữa tươi 180ml", en: "Milk box 180ml", unit: ["hộp", "box"], pack: 48, sells: 6, left: 90, price: 0.01, cost: 0.007 },
  { sku: "DEMO-COOKIE", vi: "Bánh quy sô cô la", en: "Chocolate cookies", unit: ["gói", "pack"], pack: 12, sells: 2, left: 160, price: 0.02, cost: 0.014 },
];
/** the same sales for the same day, always */
const soldOn = (r: Row, ago: number) => Math.max(0, Math.round(r.sells * (0.75 + 0.5 * (((ago * 37 + r.sku.length * 11 + r.pack) % 17) / 16))));

export async function openDemoStore(actor: Actor, language: string, timezone: string, requestId?: string): Promise<{ storeId: string }> {
  const db = getDb();
  const mine = await db.store.findMany({ where: { ownerUserId: actor.userId, isSynthetic: true, memberships: { some: { userId: actor.userId, active: true } } }, select: { id: true, _count: { select: { quotes: { where: { status: "CONFIRMED" } }, forecastRuns: true } } }, orderBy: { createdAt: "asc" } });
  const ready = mine.find((s) => s._count.quotes > 0 && s._count.forecastRuns > 0);
  if (ready) return { storeId: ready.id };
  if (await hitRateLimit(`demo-store:${actor.userId}`, 5, 60 * 60 * 1000)) throw new AppError("RATE_LIMITED", "Too many sample stores");
  const en = languageOf(language) === "en";
  const store = await createStore(actor, { name: en ? "Sample store (SYNTHETIC)" : "Cửa hàng mẫu (SYNTHETIC)", category: "GROCERY", locale: en ? "en" : "vi", timezone }, requestId);
  await db.store.update({ where: { id: store.id }, data: { isSynthetic: true } });
  try {
    const access = await requireStoreAccess(actor, store.id, "store.read");
    const today = localToday(timezone);
    const id: Record<string, string> = {};
    for (const r of GOODS) {
      id[r.sku] = (await createProduct(access, { sku: r.sku, name: en ? r.en : r.vi, baseUnit: r.unit[en ? 1 : 0], packSize: r.pack, leadDays: 2, reviewDays: 7, safetyStock: r.sells, priceMinor: usdc(r.price), priceCurrency: "USDC" } as never)).id;
      const opening = Array.from({ length: DAYS }, (_, i) => soldOn(r, i + 1)).reduce((a, b) => a + b, 0) + r.left;
      await recordMovement(access, { productId: id[r.sku]!, type: "OPENING", qty: opening, happenedAt: `${addDays(today, -DAYS - 1)}T01:00:00Z`, amount: { minor: usdc(opening * r.cost), currency: "USDC" } } as never);
    }
    for (let ago = DAYS; ago >= 1; ago--) {
      await recordDailySales(access, { date: addDays(today, -ago), deductStock: true, lines: GOODS.map((r) => ({ productId: id[r.sku]!, qty: soldOn(r, ago), unitPriceMinor: usdc(r.price), currency: "USDC" as const })) });
    }
    // two suppliers, so that there is something to compare
    for (const s of [{ name: en ? "Riverside Wholesale (SYNTHETIC)" : "Đại lý Bến Sông (SYNTHETIC)", factor: 1, fee: 0.05, lead: 2 }, { name: en ? "Quick Corner Supply (SYNTHETIC)" : "Đại lý Góc Phố (SYNTHETIC)", factor: 1.2, fee: 0, lead: 1 }]) {
      const supplier = await createSupplier(access, { name: s.name, phone: "0900000000", preferredChannel: "PHONE" });
      const q = await createQuote(access, { supplierId: supplier.id, expiresAt: `${addDays(today, 60)}T16:59:59Z`, shippingFeeMinor: usdc(s.fee), lines: GOODS.map((r) => ({ productId: id[r.sku]!, unitPriceMinor: usdc(r.cost * s.factor), moqUnits: r.pack, leadDays: s.lead })) });
      await confirmQuote(access, q.id, (await getQuote(access, q.id)).version);
    }
    await setBudget(access, { availableMinor: usdc(3), reserveMinor: "0", note: "SYNTHETIC", expectedVersion: 0 });
    await requestForecastRun(access, requestId);
  } catch (e) {
    // half a sample store helps nobody: it leaves the list, its records stay for the log
    await db.membership.updateMany({ where: { storeId: store.id }, data: { active: false } });
    throw e;
  }
  return { storeId: store.id };
}

/** Plain letters only: the sample's built-in font has no Vietnamese marks, and the invoice reader does not need them. */
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");

/** An invoice for the sample store's own products, to try the reading step. Only for a store marked synthetic. */
export async function demoInvoice(access: StoreAccess) {
  const store = await getDb().store.findUniqueOrThrow({ where: { id: access.storeId }, select: { isSynthetic: true, timezone: true } });
  if (!store.isSynthetic) throw new AppError("NOT_FOUND", "Not found");
  const products = await getDb().product.findMany({ where: { storeId: access.storeId, sku: { in: GOODS.map((g) => g.sku) } }, select: { sku: true, name: true } });
  const lines = GOODS.slice(0, 3).flatMap((g) => { const p = products.find((x) => x.sku === g.sku); return p ? [{ name: plain(p.name), unit: g.unit[1], qty: g.pack, cost: g.cost }] : []; });
  const [y, m, d] = localToday(store.timezone).split("-");
  const total = lines.reduce((n, l) => n + l.qty * l.cost, 0);
  return makeTextPdf([
    "SAMPLE TRADING LTD (SYNTHETIC)", "SYNTHETIC SAMPLE INVOICE - NO VALUE", `Invoice No: SYN-${m}${d}`, `Date: ${d}/${m}/${y}`, "Currency: USDC", "Item Unit Qty Price Amount",
    ...lines.map((l, i) => `${i + 1} ${l.name} ${l.unit} ${l.qty} ${l.cost.toFixed(3)} ${(l.qty * l.cost).toFixed(3)}`), `Total: ${total.toFixed(3)} USDC`,
  ]);
}

/** How far the tour is, from the sample store's own records. */
export async function demoProgress(access: StoreAccess) {
  const db = getDb();
  const where = { storeId: access.storeId };
  const [invoice, order, vault, terms, paid] = await Promise.all([
    db.document.count({ where: { ...where, status: "CONFIRMED" } }),
    db.purchaseOrder.findFirst({ where: { ...where, approvedAt: { not: null } }, orderBy: { createdAt: "desc" }, select: { id: true, supplierConfirmedAt: true } }),
    db.chainVault.count({ where }),
    db.escrowOrder.count({ where: { ...where, state: { notIn: ["Authorized", "Revoked", "Refunded"] } } }),
    db.escrowOrder.count({ where: { ...where, state: { in: ["Settled", "PartiallySettled"] } } }),
  ]);
  return { invoice: invoice > 0, orderId: order?.id ?? null, supplier: Boolean(order?.supplierConfirmedAt), vault: vault > 0, secured: terms > 0, paid: paid > 0, arc: getEnv().ENABLE_ARC_TESTNET };
}
