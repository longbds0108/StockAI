import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { drainForecastJobs } from "@stockai/forecast/job";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const correctRoute = await import("@/app/api/v1/stores/[storeId]/inventory/movements/[movementId]/correct/route");
const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const { productCostSummary, purchasesSummary, resolvePeriod, revenueSummary } = await import("@/lib/server/services/finance");
const sales = await import("@/lib/server/services/sales");
const costs = await import("@/lib/server/services/costs");
const inv = await import("@/lib/server/services/inventory");
const { requestForecastRun } = await import("@/lib/server/services/forecast");
const { lockStoreRow } = await import("@/lib/server/services/procurement-common");
const { makeStore, makeProduct, expectCode } = await import("./factories");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A count sets stock to what is really on the shelf. Its adjustment already makes up for every wrong line before it, so
 * reversing such a line afterwards would take the mistake out twice: 30 + 48 (typed by mistake), counted 54, minus 48 = 6.
 */
async function shop() {
  const { store, owner } = await makeStore("Count and correct");
  const product = await makeProduct(owner, store.id, { packSize: 1 });
  const access = await requireStoreAccess(owner, store.id, "inventory.move");
  const move = (type: "OPENING" | "RECEIPT" | "SALE", qty: number, minor?: number) =>
    inv.recordMovement(access, { productId: product.id, type, qty, ...(minor ? { amount: { minor: String(minor), currency: "USDC" } } : {}) } as never);
  const item = () => inv.getInventoryItem(access, product.id);
  const count = async (countedQty: number) => inv.recordCount(access, { productId: product.id, countedQty, expectedVersion: (await item()).version });
  const correct = (id: string) => inv.correctMovement(access, id, "typed by mistake");
  const today = resolvePeriod({ period: "today" }, "Asia/Ho_Chi_Minh");
  const sell = (qty: number) =>
    sales.recordDailySales(access, { date: sales.storeToday("Asia/Ho_Chi_Minh"), deductStock: true, lines: [{ productId: product.id, qty, unitPriceMinor: "20000", currency: "USDC" }] });
  /** Everything a refused correction must leave alone. */
  const everything = async () => {
    const db = getDb();
    const where = { storeId: store.id };
    return {
      balance: await db.inventoryBalance.findMany({ where }),
      ledger: await db.inventoryMovement.findMany({ where, orderBy: { id: "asc" } }),
      counts: await db.inventoryCount.findMany({ where, orderBy: { id: "asc" } }),
      costs: await db.inventoryCost.findMany({ where }),
      costEntries: await db.inventoryCostEntry.findMany({ where, orderBy: { seq: "asc" } }),
      value: await productCostSummary(access, product.id, 20),
      sales: await db.dailySale.findMany({ where, orderBy: { id: "asc" } }),
      saleAmounts: await db.saleAmount.findMany({ where, orderBy: { id: "asc" } }),
      revenue: await revenueSummary(access, today),
      purchases: await purchasesSummary(access, today),
      jobs: await db.outboxJob.findMany({ where, orderBy: { id: "asc" } }),
      runs: await db.forecastRun.findMany({ where, orderBy: { id: "asc" } }),
      forecasts: await db.forecastResult.findMany({ where, orderBy: { id: "asc" } }),
      revision: (await db.store.findUniqueOrThrow({ where: { id: store.id } })).dataRevision,
      audit: await db.auditEvent.count({ where }),
    };
  };
  const sound = async () => {
    expect(await inv.reconcileStore(access)).toEqual([]);
    expect(await costs.reconcileCosts(access)).toEqual([]);
  };
  return { store, owner, product, access, move, sell, item, count, correct, everything, sound };
}

describe("correcting a movement that was counted since", () => {
  it("30 + 48 by mistake, counted 54: the correction is refused and nothing at all changes", async () => {
    const s = await shop();
    await s.move("OPENING", 30, 300_000);
    const wrong = await s.move("RECEIPT", 48, 576_000);
    await s.count(54);
    const before = await s.everything();
    expect(before.value).toMatchObject({ onHand: 54, valueMinor: "606462", averageMinor: "11231" }); // 876,000 × 54 / 78

    await expectCode(s.correct(wrong.id), "COUNTED_SINCE");
    expect(await s.everything()).toEqual(before);
    expect((await s.item()).onHand).toBe(54);
    await s.sound();
  });

  it("the money of a wrong receipt: reversing the count, then the receipt, then counting again puts purchases and cost right", async () => {
    const s = await shop();
    await s.move("OPENING", 30, 300_000);
    const wrong = await s.move("RECEIPT", 48, 576_000);
    await s.count(54);
    expect((await s.everything()).purchases.totals).toEqual([{ currency: "USDC", minor: "576000" }]);
    const countLine = await getDb().inventoryMovement.findFirstOrThrow({ where: { productId: s.product.id, type: "COUNT_ADJUSTMENT" } });

    await s.correct(countLine.id);
    await s.correct(wrong.id);
    await s.count(54);
    const after = await s.everything();
    expect(after.value).toMatchObject({ onHand: 54, valueMinor: "540000", averageMinor: "10000" });
    expect(after.purchases.totals).toEqual([]);
    // nothing was overwritten: the three wrong lines, their two reversals and the new count are all in the ledger
    expect(await getDb().inventoryMovement.count({ where: { productId: s.product.id } })).toBe(6);
    await s.sound();
  });

  it("the same way is refused when it would need more stock than there is, and then changes nothing more", async () => {
    const s = await shop();
    await s.move("OPENING", 30, 300_000);
    const wrong = await s.move("RECEIPT", 48, 576_000);
    await s.count(54);
    await s.sell(40);
    const countLine = await getDb().inventoryMovement.findFirstOrThrow({ where: { productId: s.product.id, type: "COUNT_ADJUSTMENT" } });
    await s.correct(countLine.id); // 14 + 24 = 38, the receipt was 48
    const before = await s.everything();
    await expectCode(s.correct(wrong.id), "INSUFFICIENT_STOCK");
    expect(await s.everything()).toEqual(before);
    await s.count(14); // the shelf still holds 14
    expect((await s.item()).onHand).toBe(14);
    await s.sound();
  });

  it("with sales and a finished forecast: a refusal leaves revenue, profit, purchases, forecast and its jobs alone too", async () => {
    const s = await shop();
    await s.move("OPENING", 30, 300_000);
    const wrong = await s.move("RECEIPT", 48, 576_000);
    await s.count(54);
    await s.sell(3);
    await requestForecastRun(await requireStoreAccess(s.owner, s.store.id, "forecast.run"));
    await drainForecastJobs({ db: getDb() }, 200);
    const before = await s.everything();
    expect(before.revenue.totals).toMatchObject([{ currency: "USDC", revenueMinor: "60000", cogsMinor: "33692", grossProfitMinor: "26308" }]);
    expect(before.purchases.totals).toEqual([{ currency: "USDC", minor: "576000" }]);
    expect(before.forecasts.length).toBeGreaterThan(0);
    expect(before.jobs.length).toBeGreaterThan(0);

    await expectCode(s.correct(wrong.id), "COUNTED_SINCE");
    expect(await s.everything()).toEqual(before);
    await s.sound();
  });

  it("the API answers 409 and says what was counted; the same request again gives the same answer", async () => {
    const s = await shop();
    session.actor = s.owner;
    await s.move("OPENING", 30);
    const wrong = await s.move("RECEIPT", 48);
    await s.count(54);
    const before = await s.everything();
    const key = randomUUID();
    for (let i = 0; i < 2; i++) {
      const req = new Request(`http://localhost:3000/api/v1/stores/${s.store.id}/inventory/movements/${wrong.id}/correct`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, origin: "http://localhost:3000" }, body: JSON.stringify({ reason: "typed by mistake" }) });
      const res = await correctRoute.POST(req, { params: Promise.resolve({ storeId: s.store.id, movementId: wrong.id }) });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatchObject({ code: "COUNTED_SINCE", details: { countedQty: 54 } });
    }
    expect(await s.everything()).toEqual(before);
    session.actor = null;
  });

  it("a count that finds no difference confirms the stock too", async () => {
    const s = await shop();
    await s.move("OPENING", 30);
    const wrong = await s.move("RECEIPT", 48);
    expect((await s.count(78)).status).toBe("NO_CHANGE");
    await expectCode(s.correct(wrong.id), "COUNTED_SINCE");
    expect((await s.item()).onHand).toBe(78);
  });

  it("several counts: only what was recorded after the last one can be corrected", async () => {
    const s = await shop();
    await s.move("OPENING", 30);
    const first = await s.move("RECEIPT", 48);
    const count1 = await s.count(54);
    const second = await s.move("RECEIPT", 10);
    const sale = await s.move("SALE", 4);
    await s.count(58);
    const third = await s.move("RECEIPT", 7, 70_000);
    for (const id of [first.id, count1.movement!.id, second.id, sale.id]) await expectCode(s.correct(id), "COUNTED_SINCE");
    expect((await s.item()).onHand).toBe(65);
    await s.correct(third.id);
    expect((await s.item()).onHand).toBe(58);
    await expectCode(s.correct(third.id), "ALREADY_CORRECTED");
    await s.sound();
  });

  it("before any count a correction works as before, and a later count stands", async () => {
    const s = await shop();
    await s.move("OPENING", 30, 300_000);
    const wrong = await s.move("RECEIPT", 48, 576_000);
    await s.correct(wrong.id);
    expect(await productCostSummary(s.access, s.product.id, 5)).toMatchObject({ onHand: 30, valueMinor: "300000" });
    await s.count(28);
    expect((await s.item()).onHand).toBe(28);
    await s.sound();
  });

  it("a mistyped count can itself be reversed; the lines before it can then be corrected again", async () => {
    const s = await shop();
    await s.move("OPENING", 30);
    const wrong = await s.move("RECEIPT", 48);
    const typo = await s.count(5);
    await expectCode(s.correct(wrong.id), "COUNTED_SINCE");
    await s.correct(typo.movement!.id);
    expect((await s.item()).onHand).toBe(78);
    await s.correct(wrong.id);
    expect((await s.item()).onHand).toBe(30);
    await s.sound();
  });

  it("a count of another product, or in another store, does not matter", async () => {
    const s = await shop();
    const other = await shop();
    await s.move("OPENING", 30);
    const wrong = await s.move("RECEIPT", 48);
    await other.count(5);
    const p2 = await makeProduct(s.owner, s.store.id, { packSize: 1 });
    await inv.recordCount(s.access, { productId: p2.id, countedQty: 9, expectedVersion: 0 });
    await expectCode(inv.correctMovement(other.access, wrong.id, "not my store"), "NOT_FOUND");
    await s.correct(wrong.id);
    expect((await s.item()).onHand).toBe(30);
  });

  it("the time a person types in does not decide, the order of recording does", async () => {
    const s = await shop();
    await s.move("OPENING", 30);
    await s.count(54);
    // typed in after the count, for goods that came yesterday: the count does not make up for this line
    const late = await inv.recordMovement(s.access, { productId: s.product.id, type: "RECEIPT", qty: 48, happenedAt: new Date(Date.now() - 86_400_000).toISOString() } as never);
    await s.correct(late.id);
    expect((await s.item()).onHand).toBe(54);
  });

  it.each(["count first", "correction first"])("both at the same moment, %s: the second one sees the first, never 6", async (order) => {
    for (let i = 0; i < 4; i++) {
      const s = await shop();
      await s.move("OPENING", 30, 300_000);
      const wrong = await s.move("RECEIPT", 48, 576_000);
      const { version } = await s.item();
      const count = () => inv.recordCount(s.access, { productId: s.product.id, countedQty: 54, expectedVersion: version });
      const correct = () => s.correct(wrong.id);
      // someone else is writing to the store: both requests have begun and wait in line, in a known order
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      const other = getDb().$transaction(async (tx) => { await lockStoreRow(tx, s.store.id); await gate; });
      await sleep(60);
      const first = order === "count first" ? count() : correct();
      await sleep(80);
      const second = order === "count first" ? correct() : count();
      const both = Promise.allSettled([first, second]);
      await sleep(80);
      open();
      await other;
      const codes = (await both).map((r) => (r.status === "fulfilled" ? "ok" : String((r.reason as { code?: string }).code)));
      expect(codes).toEqual(["ok", order === "count first" ? "COUNTED_SINCE" : "VERSION_CONFLICT"]);
      expect((await s.item()).onHand).toBe(order === "count first" ? 54 : 30);
      await s.sound();
    }
  });

  it("two people correct the same line at once: one line is written, the other person is told", async () => {
    const s = await shop();
    await s.move("OPENING", 30);
    const wrong = await s.move("RECEIPT", 48);
    const codes = (await Promise.allSettled([1, 2, 3, 4].map(() => s.correct(wrong.id)))).map((r) => (r.status === "fulfilled" ? "ok" : String((r.reason as { code?: string }).code)));
    expect(codes.sort()).toEqual(["ALREADY_CORRECTED", "ALREADY_CORRECTED", "ALREADY_CORRECTED", "ok"]);
    expect((await s.item()).onHand).toBe(30);
  });

  it("many people at once: sales, goods, a count and corrections end in a stock that equals the ledger", async () => {
    const s = await shop();
    await s.move("OPENING", 200, 2_000_000);
    const wrong = await Promise.all(Array.from({ length: 5 }, () => s.move("RECEIPT", 10, 100_000)));
    const { version } = await s.item();
    const results = await Promise.allSettled([
      ...wrong.map((w) => s.correct(w.id)),
      ...Array.from({ length: 5 }, () => s.move("SALE", 2)),
      inv.recordCount(s.access, { productId: s.product.id, countedQty: 190, expectedVersion: version }),
      ...wrong.map((w) => s.correct(w.id)),
    ]);
    const codes = results.map((r) => (r.status === "fulfilled" ? "ok" : String((r.reason as { code?: string }).code)));
    for (const c of codes) expect(["ok", "ALREADY_CORRECTED", "COUNTED_SINCE", "VERSION_CONFLICT"]).toContain(c);
    // no line was reversed twice, and no line was reversed after a count that covers it
    const ledger = await getDb().inventoryMovement.findMany({ where: { storeId: s.store.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    const reversed = ledger.filter((m) => m.correctsId).map((m) => m.correctsId);
    expect(new Set(reversed).size).toBe(reversed.length);
    const at = ledger.findIndex((m) => m.type === "COUNT_ADJUSTMENT");
    if (at >= 0) for (const m of ledger.slice(at)) expect(m.correctsId && wrong.some((w) => w.id === m.correctsId)).toBeFalsy();
    // the order of recording is the order of the ledger: every line continues from the one before
    ledger.reduce((stock, m) => (expect(m.balanceAfter).toBe(stock + m.delta), m.balanceAfter), 0);
    await s.sound();
  });
});
