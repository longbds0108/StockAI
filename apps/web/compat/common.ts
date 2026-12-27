/**
 * Compatibility of the released application with a migrated database (docs/evidence/M3.2-hardening.md). SYNTHETIC data.
 * packages/db/scripts/neon-branch-check.sh copies this folder into the released code and runs the numbered steps in
 * order, some with the released code and some with this code, on ONE database. Not part of `pnpm test`.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createStore } from "@/lib/server/services/stores";
import * as inv from "@/lib/server/services/inventory";
import * as sales from "@/lib/server/services/sales";
import * as imports from "@/lib/server/services/imports";
import { createSupplier } from "@/lib/server/services/suppliers";
import { createQuote, confirmQuote, getQuote } from "@/lib/server/services/quotes";
import { createOrder, submitOrder, approveOrder } from "@/lib/server/services/orders";
import { createSupplierLink, respondSupplierLink } from "@/lib/server/services/supplier-links";
import { makeUser, makeProduct } from "../test/factories";
export const FILE = process.env.COMPAT_STATE!;
export type Shop = { owner: { userId: string; email: string | null }; storeId: string; a: string; b: string; order: { id: string; lineId: string } };
export type State = { vnd: Shop; usdc: Shop; other: Shop; recordsCosts: boolean };
export const load = (): State => JSON.parse(fs.readFileSync(FILE, "utf8"));
export const save = (s: State) => fs.writeFileSync(FILE, JSON.stringify(s));
export const day = (n: number) => new Date(Date.parse(`${sales.storeToday("Asia/Ho_Chi_Minh")}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
export const access = (s: Shop) => requireStoreAccess(s.owner as never, s.storeId, "store.read");
export async function move(s: Shop, productId: string, type: "OPENING" | "RECEIPT" | "SALE" | "SHRINKAGE" | "CUSTOMER_RETURN", qty: number, amount?: { minor: string; currency: "VND" | "USDC" }) {
  return inv.recordMovement(await access(s), { productId, type, qty, reason: "compat", ...(amount ? { amount } : {}) } as never);
}
export async function sell(s: Shop, date: string, lines: object[]) {
  return sales.recordDailySales(await access(s), { date, deductStock: true, lines } as never);
}
export async function order(s: { owner: Shop["owner"]; storeId: string }, productId: string, qty: number, unit: string, currency: "VND" | "USDC") {
  const a = await access(s as Shop);
  const sup = await createSupplier(a, { name: `S ${randomUUID().slice(0, 6)}`, phone: "0900000001" } as never);
  const q = await createQuote(a, { supplierId: sup.id as string, currency, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), shippingFeeMinor: "0", lines: [{ productId, unitPriceMinor: unit, moqUnits: 1, leadDays: 2 }] } as never);
  await confirmQuote(a, q.id, (await getQuote(a, q.id)).version);
  let o = await createOrder(a, { supplierId: sup.id as string, quoteId: q.id, lines: [{ productId, qtyOrdered: qty }] } as never);
  o = await submitOrder(a, o.id, o.version);
  await approveOrder(a, o.id, { revision: o.revision, approvedHash: o.contentHash } as never);
  const link = await createSupplierLink(a, o.id, {});
  await respondSupplierLink(link.url.split("#").pop()!, { decision: "CONFIRMED" } as never);
  return { id: o.id as string, lineId: o.lines[0]!.id as string };
}
export async function shop(currency: "VND" | "USDC", price: string, unit: string): Promise<Shop> {
  const owner = await makeUser("compat");
  const store = await createStore(owner, { name: `Compat ${currency} (SYNTHETIC)`, category: "GROCERY", mode: "WEB2_VND", timezone: "Asia/Ho_Chi_Minh", currency, country: currency === "VND" ? "VN" : "SG" } as never);
  const p = async (sku: string) => (await makeProduct(owner, store.id, { sku, packSize: 1, safetyStock: 0, priceMinor: price, priceCurrency: currency } as never)).id as string;
  const [a, b] = [await p("A"), await p("B")];
  return { owner, storeId: store.id, a, b, order: await order({ owner, storeId: store.id }, a, 40, unit, currency) };
}
export { getDb, inv, sales, imports };
