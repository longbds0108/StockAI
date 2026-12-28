import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs } from "@stockai/forecast/job";
import { askAssistantSchema } from "@stockai/shared";
import type { AssistantProvider } from "@/lib/server/assistant/provider";
import { getDb } from "@/lib/server/db";
import { resetEnvCacheForTests } from "@/lib/server/env";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { askAssistant } from "@/lib/server/services/assistant";
import { setBudget } from "@/lib/server/services/budget";
import * as fc from "@/lib/server/services/forecast";
import { recordMovement } from "@/lib/server/services/inventory";
import { orderProposals } from "@/lib/server/services/order-proposals";
import * as orders from "@/lib/server/services/orders";
import * as quotes from "@/lib/server/services/quotes";
import { recordDailySales } from "@/lib/server/services/sales";
import { createSupplier } from "@/lib/server/services/suppliers";
import { addMemberDirect, makeProduct, makeStore } from "./factories";

/** Answers with a fixed text and page; no test here calls the real model. */
class Fixed implements AssistantProvider {
  readonly name = "deepseek" as const;
  constructor(private readonly pages: string[]) {}
  async complete() {
    return { answer: "See the suggestions below.", pages: this.pages as never, inputTokens: 1, outputTokens: 1 };
  }
}
const ask = (question: string) => askAssistantSchema.parse({ question, history: [], consent: true });

/** A store selling about ten a day with two left, so the forecast asks for more. */
async function lowStock() {
  const { store, owner } = await makeStore("Proposals (SYNTHETIC)");
  const access = await requireStoreAccess(owner, store.id, "order.create");
  const cola = await makeProduct(owner, store.id, { sku: "COLA", name: "Cola 330ml", baseUnit: "can", packSize: 1, leadDays: 2, reviewDays: 7 });
  await recordMovement(access, { productId: cola.id, type: "OPENING", qty: 2 });
  const today = localToday(store.timezone);
  for (let i = 1; i <= 21; i++) await recordDailySales(access, { date: addDays(today, -i), deductStock: false, lines: [{ productId: cola.id, qty: 9 + (i % 3) }] });
  await fc.requestForecastRun(access);
  await drainForecastJobs({ db: getDb() }, 500); // other test files may have left jobs in the queue
  const quote = async (name: string, unitPriceMinor: string, moqUnits: number, confirm = true) => {
    const s = await createSupplier(access, { name });
    const q = await quotes.createQuote(access, { supplierId: s.id, expiresAt: new Date(Date.now() + 9 * 86_400_000).toISOString(), shippingFeeMinor: "0", lines: [{ productId: cola.id, unitPriceMinor, moqUnits, leadDays: 2 }] });
    if (confirm) await quotes.confirmQuote(access, q.id, 1);
    return { supplierId: s.id as string, quoteId: q.id };
  };
  const wanted = (await fc.listForecastItems(access, { pageSize: 10 })).items[0]!.reorderQty!;
  return { store, owner, access, cola, quote, wanted };
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCacheForTests();
});

describe("order proposals", () => {
  it("proposes the forecast quantity at the lowest confirmed price; an unconfirmed price is never used", async () => {
    const s = await lowStock();
    expect(s.wanted).toBeGreaterThan(0);
    expect(await orderProposals(s.access)).toEqual([]); // no price yet
    await s.quote("Dear", "400000", 1);
    const cheap = await s.quote("Cheap", "300000", 1);
    await s.quote("Not confirmed", "100000", 1, false);
    const [p, ...rest] = await orderProposals(s.access);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ quoteId: cheap.quoteId, supplierName: "Cheap", currency: "USDC", totalMinor: (300_000n * BigInt(s.wanted)).toString(), lines: [{ productId: s.cola.id, qty: s.wanted, raisedToMinimum: false }] });
  });

  it("counts the supplier's minimum in the comparison and says when the quantity was raised", async () => {
    const s = await lowStock();
    // cheaper for each unit, far dearer for the quantity that has to be bought
    await s.quote("Bulk", "290000", s.wanted * 10);
    const small = await s.quote("Small", "300000", 1);
    expect((await orderProposals(s.access))[0]!.quoteId).toBe(small.quoteId);

    const only = await lowStock();
    await only.quote("Bulk only", "290000", only.wanted + 5);
    expect((await orderProposals(only.access))[0]!.lines[0]).toMatchObject({ qty: only.wanted + 5, raisedToMinimum: true });
  });

  it("marks a proposal over the budget, and drops a product that is already on an open order", async () => {
    const s = await lowStock();
    const q = await s.quote("Supplier", "300000", 1);
    await setBudget(s.access, { availableMinor: "300000", reserveMinor: "0", expectedVersion: 0 });
    expect((await orderProposals(s.access))[0]!.overBudget).toBe(true);
    await setBudget(s.access, { availableMinor: "900000000", reserveMinor: "0", expectedVersion: 1 });
    expect((await orderProposals(s.access))[0]!.overBudget).toBe(false);
    const o = await orders.createOrder(s.access, { ...q, lines: [{ productId: s.cola.id, qtyOrdered: s.wanted }] });
    await orders.submitOrder(s.access, o.id, o.version);
    expect(await orderProposals(s.access)).toEqual([]);
  });

  it("shows nothing to a person who may not order, and nothing of another store", async () => {
    const s = await lowStock();
    await s.quote("Supplier", "300000", 1);
    const as = async (role: "STAFF" | "VIEWER") => orderProposals(await requireStoreAccess(await addMemberDirect(s.store.id, role), s.store.id, "store.read"));
    expect(await as("VIEWER")).toEqual([]);
    expect(await as("STAFF")).toHaveLength(1); // staff prepare drafts; approval stays with the owner
    const other = await makeStore("Other store");
    expect(await orderProposals(await requireStoreAccess(other.owner, other.store.id, "order.create"))).toEqual([]);
  });

  it("the assistant shows these proposals beside its answer and creates nothing", async () => {
    vi.stubEnv("AI_MODE", "deepseek");
    vi.stubEnv("LLM_API_KEY", "test-key-not-real");
    resetEnvCacheForTests();
    const s = await lowStock();
    await s.quote("Supplier", "300000", 1);
    const before = await getDb().purchaseOrder.count({ where: { storeId: s.store.id } });
    const a = await askAssistant(s.access, ask("What should I order today?"), undefined, new Fixed(["recommendations"]));
    expect(a.proposals).toEqual(await orderProposals(s.access));
    expect(a.proposals).toHaveLength(1);
    const b = await askAssistant(s.access, ask("How many cans are left?"), undefined, new Fixed([]));
    expect(b.proposals ?? []).toEqual([]);
    expect(await getDb().purchaseOrder.count({ where: { storeId: s.store.id } })).toBe(before);
  });
});
