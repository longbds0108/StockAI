/**
 * A demo store for LOCAL development: "USDC Demo Store", 20 products, 45 days of sales, three suppliers and the
 * situations StockAI is made for. Everything is SYNTHETIC and the store says so on every page. It goes through the same
 * services as the app, so every rule of the app holds for it. It sends nothing to a chain and stores no transaction.
 *
 * The figures come from a fixed formula: the same day gives the same store. Run: pnpm db:seed (again: --new makes
 * another store; nothing is ever deleted).
 */
import path from "node:path";
import { config } from "dotenv";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs } from "@stockai/forecast/job";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getBudget, setBudget } from "@/lib/server/services/budget";
import { openDispute } from "@/lib/server/services/disputes";
import { listForecastItems, requestForecastRun } from "@/lib/server/services/forecast";
import { recordMovement } from "@/lib/server/services/inventory";
import { approveOrder, createOrder, getOrder, submitOrder } from "@/lib/server/services/orders";
import { createProduct } from "@/lib/server/services/products";
import { confirmQuote, createQuote, getQuote } from "@/lib/server/services/quotes";
import { receiveGoods } from "@/lib/server/services/receipts";
import { recordDailySales } from "@/lib/server/services/sales";
import { createStore } from "@/lib/server/services/stores";
import { recordOwnerAnswer } from "@/lib/server/services/supplier-links";
import { createSupplier } from "@/lib/server/services/suppliers";

config({ path: path.resolve(__dirname, "../../../.env"), quiet: true });

const NAME = "USDC Demo Store (SYNTHETIC)";
const TIMEZONE = "Asia/Ho_Chi_Minh";
const DAYS = 45;
const usdc = (v: number) => BigInt(Math.round(v * 1_000_000)).toString();

type Row = { sku: string; name: string; unit: string; pack: number; /** average sales a day; 0 = none */ sells: number; price: number; cost: number; lead: number; /** stock today, in days of sales, or a number of units when nothing sells */ left: number; estimate?: string; min?: number; max?: number };
const p = (sku: string, name: string, unit: string, pack: number, sells: number, price: number, cost: number, lead: number, left: number, more: Partial<Row> = {}): Row => ({ sku, name, unit, pack, sells, price, cost, lead, left, ...more });
const PRODUCTS: Row[] = [
  // sold out, or gone before a delivery can arrive
  p("COLA-330", "Cola can 330ml", "can", 24, 15, 0.45, 0.3, 2, 0),
  p("WATER-500", "Mineral water 500ml", "bottle", 24, 18, 0.25, 0.14, 1, 1),
  p("MILK-1L", "UHT milk 1L", "carton", 12, 4, 1.35, 1.05, 2, 1.5),
  p("NOODLE-SHRIMP", "Instant noodles, shrimp", "pack", 30, 25, 0.2, 0.13, 2, 2),
  p("EGGS-10", "Eggs, tray of 10", "tray", 1, 5, 1.4, 1.1, 1, 1),
  // enough for now
  p("ORANGE-330", "Orange soda can 330ml", "can", 24, 10, 0.45, 0.3, 2, 12),
  p("WATER-1500", "Mineral water 1.5L", "bottle", 12, 6, 0.45, 0.28, 1, 10),
  p("MILK-180", "Milk box 180ml", "box", 48, 20, 0.35, 0.24, 2, 9),
  p("NOODLE-CUP", "Cup noodles, beef", "cup", 24, 6, 0.55, 0.38, 2, 14, { min: 24, max: 144 }),
  p("COOKIES", "Chocolate cookies", "pack", 24, 5, 0.65, 0.42, 3, 13),
  p("CHIPS", "Spicy shrimp chips", "pack", 20, 8, 0.3, 0.18, 3, 11),
  p("TEA-455", "Green tea bottle 455ml", "bottle", 24, 8, 0.45, 0.29, 2, 10),
  p("ENERGY-250", "Energy drink can 250ml", "can", 24, 6, 0.55, 0.36, 2, 12),
  p("BREAD", "Sandwich bread", "loaf", 1, 4, 1.05, 0.8, 1, 4),
  p("OIL-1L", "Cooking oil 1L", "bottle", 12, 1.5, 2.3, 1.85, 3, 12),
  // far too much
  p("CAKE-12", "Sponge cakes, box of 12", "box", 12, 1, 2.5, 1.9, 3, 95),
  p("COFFEE-18", "Instant coffee, 18 sachets", "box", 24, 1.2, 2.3, 1.7, 3, 80),
  // dead stock: 45 days recorded, none sold (a day without a record would only be unknown)
  p("CANDLES", "Birthday candles", "pack", 10, 0, 0.9, 0.5, 5, 40),
  // new: the owner's estimate only
  p("OAT-MILK-1L", "Oat milk 1L", "carton", 12, 0, 2.2, 1.6, 3, 10, { estimate: "3" }),
  // new, and nothing known yet
  p("KOMBUCHA", "Kombucha bottle 330ml", "bottle", 12, 0, 1.9, 1.3, 4, 0),
];

/** the same number for the same product and day, always */
function noise(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}
const soldOn = (r: Row, daysAgo: number, weekday: number) => Math.max(0, Math.round(r.sells * (weekday === 0 || weekday === 6 ? 1.25 : 0.92) * (0.7 + 0.6 * noise(`${r.sku}:${daysAgo}`))));

function assertLocal() {
  const host = new URL(process.env.DATABASE_URL ?? "postgresql://missing").hostname;
  if ((process.env.APP_ENV ?? "local") !== "local" || !["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) || process.env.VERCEL || process.env.RAILWAY_ENVIRONMENT_ID || process.env.NODE_ENV === "production") {
    throw new Error("Demo data is for a database on this computer only. There is no way around this check.");
  }
}

async function main() {
  assertLocal();
  const db = getDb();
  const user = async (email: string, name: string) => db.user.upsert({ where: { email }, update: {}, create: { email, name } });
  const ownerRow = await user("demo.owner@stockai.local", "Demo owner");
  const existing = await db.store.findFirst({ where: { ownerUserId: ownerRow.id, name: NAME }, select: { id: true } });
  if (existing && !process.argv.includes("--new")) return console.log(`The demo store is already there (${existing.id}). Add --new for another one.`);

  const owner = { userId: ownerRow.id, email: ownerRow.email };
  const store = await createStore(owner, { name: NAME, category: "GROCERY", country: "VN", locale: "en-VN", timezone: TIMEZONE });
  await db.store.update({ where: { id: store.id }, data: { isSynthetic: true } });
  for (const [email, name, role] of [["demo.manager@stockai.local", "Demo manager", "MANAGER"], ["demo.staff@stockai.local", "Demo staff", "STAFF"]] as const) {
    await db.membership.create({ data: { storeId: store.id, userId: (await user(email, name)).id, role } });
  }
  const access = await requireStoreAccess(owner, store.id, "store.read");
  const today = localToday(TIMEZONE);
  const day = (ago: number) => addDays(today, -ago);
  const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();

  const id: Record<string, string> = {};
  for (const r of PRODUCTS) {
    id[r.sku] = (await createProduct(access, { sku: r.sku, name: r.name, baseUnit: r.unit, packSize: r.pack, leadDays: r.lead, reviewDays: 7, safetyStock: Math.ceil(r.sells), estimatedDailySales: r.estimate ?? null, priceMinor: usdc(r.price), priceCurrency: "USDC", minQty: r.min ?? null, maxQty: r.max ?? null })).id;
    const sold = Array.from({ length: DAYS }, (_, i) => soldOn(r, i + 1, weekday(day(i + 1)))).reduce((a, b) => a + b, 0);
    const opening = sold + Math.round(r.sells ? r.left * r.sells : r.left);
    if (opening > 0) await recordMovement(access, { productId: id[r.sku]!, type: "OPENING", qty: opening, happenedAt: `${day(DAYS + 1)}T01:00:00Z`, amount: { minor: usdc(opening * r.cost), currency: "USDC" } });
  }
  for (let ago = DAYS; ago >= 1; ago--) {
    const lines = PRODUCTS.filter((r) => r.sells > 0 || r.sku === "CANDLES").map((r) => ({ productId: id[r.sku]!, qty: soldOn(r, ago, weekday(day(ago))), unitPriceMinor: usdc(r.price), currency: "USDC" as const }));
    await recordDailySales(access, { date: day(ago), deductStock: true, lines });
  }

  const supplier = async (name: string, factor: number, moqPacks: number, extraDays: number, fee: number, skus: string[]) => {
    const s = await createSupplier(access, { name, phone: "0900000000", preferredChannel: "ZALO", country: "VN", language: "vi" });
    const q = await createQuote(access, {
      supplierId: s.id, expiresAt: `${addDays(today, 21)}T16:59:59Z`, shippingFeeMinor: usdc(fee),
      lines: PRODUCTS.filter((r) => skus.includes(r.sku)).map((r) => ({ productId: id[r.sku]!, unitPriceMinor: usdc(r.cost * factor), moqUnits: r.pack * moqPacks, leadDays: r.lead + extraDays })),
    });
    await confirmQuote(access, q.id, (await getQuote(access, q.id)).version);
    return { supplierId: s.id, quoteId: q.id };
  };
  const drinks = ["COLA-330", "ORANGE-330", "WATER-500", "WATER-1500", "TEA-455", "ENERGY-250", "MILK-1L", "MILK-180", "OAT-MILK-1L"];
  const near = await supplier("Riverside Wholesale (SYNTHETIC)", 1, 1, 0, 0.5, PRODUCTS.filter((r) => r.sku !== "KOMBUCHA").map((r) => r.sku));
  await supplier("Harbor Beverages (SYNTHETIC)", 0.93, 5, 2, 0, drinks);
  await supplier("Quick Corner Supply (SYNTHETIC)", 1.08, 1, -1, 0, ["COLA-330", "WATER-500", "NOODLE-SHRIMP", "EGGS-10", "MILK-1L"]);

  const order = async (lines: [string, number][], until: "submitted" | "approved" | "confirmed") => {
    let o = await createOrder(access, { ...near, lines: lines.map(([sku, qtyOrdered]) => ({ productId: id[sku]!, qtyOrdered })), expectedDeliveryDate: addDays(today, 2), note: "SYNTHETIC" });
    o = await submitOrder(access, o.id, o.version);
    if (until === "submitted") return o;
    o = await approveOrder(access, o.id, { revision: o.revision, approvedHash: o.contentHash });
    if (until === "confirmed") await recordOwnerAnswer(access, o.id, { decision: "CONFIRMED", reference: "SYNTHETIC: agreed on the phone" });
    return getOrder(access, o.id);
  };
  await order([["CHIPS", 40]], "submitted");
  await order([["ORANGE-330", 48], ["TEA-455", 24]], "approved");
  const partial = await order([["MILK-180", 96]], "confirmed");
  await receiveGoods(access, partial.id, { deliveryRef: "DN-DEMO-1", lines: [{ orderLineId: partial.lines[0]!.id, qtyGood: 48 }] });
  const bad = await order([["COOKIES", 48]], "confirmed");
  await receiveGoods(access, bad.id, { deliveryRef: "DN-DEMO-2", lines: [{ orderLineId: bad.lines[0]!.id, qtyGood: 36, qtyDamaged: 12 }] });
  await openDispute(access, bad.id, { reason: "DAMAGED", description: "12 packs arrived crushed (SYNTHETIC)" });
  // less than the whole reorder plan costs: the plan has to choose
  await setBudget(access, { availableMinor: usdc(150), reserveMinor: usdc(10), note: "SYNTHETIC", expectedVersion: 0 });

  await requestForecastRun(access);
  await drainForecastJobs({ db, workerId: "seed", log: () => undefined } as never);
  const f = await listForecastItems(access, { pageSize: 100 });
  const risks = Object.fromEntries([...Map.groupBy(f.items, (i) => i.risk)].map(([k, v]) => [k, v.length]));
  console.log("SYNTHETIC demo store:", { id: store.id, mode: store.mode, products: PRODUCTS.length, salesDays: DAYS, risks, spendable: (await getBudget(access)).spendableMinor });
  console.log("Sign in locally as demo.owner@stockai.local (the sign-in page shows the link).");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => getDb().$disconnect());
