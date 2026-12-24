import { describe, expect, it } from "vitest";
import { addDays, localToday } from "@stockai/forecast";
import { drainForecastJobs } from "@stockai/forecast/job";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import * as inv from "@/lib/server/services/inventory";
import * as sales from "@/lib/server/services/sales";
import * as fc from "@/lib/server/services/forecast";
import { makeStore, makeProduct } from "./factories";

// M2.1 A2: server-side paging, search, filters, sort, and store-wide aggregates computed over every product.
const TZ = "Asia/Ho_Chi_Minh";
const today = () => localToday(TZ);
const drain = () => drainForecastJobs({ db: getDb() }, 200);

async function setupStore(label: string, count: number, prefix = label.slice(0, 3).toUpperCase()) {
  const { store, owner } = await makeStore(label);
  const access = await requireStoreAccess(owner, store.id, "inventory.move");
  const ids: { id: string; sku: string; name: string }[] = [];
  for (let k = 0; k < count; k++) {
    const sku = `${prefix}-${String(k).padStart(2, "0")}`;
    const name = k % 2 === 0 ? `Sản phẩm chẵn ${k}` : `Sản phẩm lẻ ${k}`;
    const p = await makeProduct(owner, store.id, { sku, name, baseUnit: "cái", packSize: 1, leadDays: 2, reviewDays: 7 });
    ids.push({ id: p.id, sku, name });
    // products 0..count-1 get different stock and sales, so the forecast has a spread of risks
    if (k !== count - 1) await inv.recordMovement(access, { productId: p.id, type: "OPENING", qty: 5 + k * 12 });
    if (k < count - 2) {
      for (let i = 1; i <= 25; i++) {
        await sales.recordDailySales(access, { date: addDays(today(), -i), deductStock: false, lines: [{ productId: p.id, qty: 2 + ((k + i) % 6) }] });
      }
    }
  }
  await fc.requestForecastRun(await requireStoreAccess(owner, store.id, "forecast.run"));
  await drain();
  return { store, owner, access, ids };
}

describe("forecast list: server-side paging, search, filters and sort (A2)", () => {
  it("aggregates cover every product of the run, and the pages together contain each product exactly once", async () => {
    const { access, ids } = await setupStore("Liệt kê", 9);
    const overview = await fc.getForecastOverview(access);
    expect(overview.aggregates?.products).toBe(9);
    const byRisk = overview.aggregates!.byRisk;
    expect(Object.values(byRisk).reduce((a, b) => a + b, 0)).toBe(9);

    const seen: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const r = await fc.listForecastItems(access, { page, pageSize: 4 });
      expect(r.page.total).toBe(9);
      expect(r.page.totalPages).toBe(3);
      expect(r.items.length).toBe(page < 3 ? 4 : 1);
      seen.push(...r.items.map((i) => i.productId));
    }
    expect(new Set(seen).size).toBe(9);
    expect(seen.every((id) => ids.some((x) => x.id === id))).toBe(true);
  });

  it("the page size is capped at 100 and a page past the end is empty with the total intact", async () => {
    const { access } = await setupStore("Trang cuối", 5);
    expect((await fc.listForecastItems(access, { pageSize: 500 })).page.pageSize).toBe(100);
    const past = await fc.listForecastItems(access, { page: 50, pageSize: 2 });
    expect(past.items).toHaveLength(0);
    expect(past.page.total).toBe(5);
  });

  it("search matches name and SKU, ignoring case", async () => {
    const { access } = await setupStore("Tìm kiếm", 6, "TKM");
    const byName = await fc.listForecastItems(access, { q: "CHẴN" });
    expect(byName.page.total).toBe(3);
    expect(byName.items.every((i) => i.name.toLowerCase().includes("chẵn"))).toBe(true);
    const bySku = await fc.listForecastItems(access, { q: "tkm-03" });
    expect(bySku.items.map((i) => i.sku)).toEqual(["TKM-03"]);
  });

  it("search treats % and _ as plain characters", async () => {
    const { access } = await setupStore("Ký tự", 3);
    expect((await fc.listForecastItems(access, { q: "%" })).page.total).toBe(0);
    expect((await fc.listForecastItems(access, { q: "_" })).page.total).toBe(0);
  });

  it("filters by risk, by recommendation and by days-of-supply presence; the filtered counts match the aggregates", async () => {
    const { access } = await setupStore("Bộ lọc", 10);
    const overview = await fc.getForecastOverview(access);
    const recommended = await fc.listForecastItems(access, { orderRecommended: true, pageSize: 100 });
    expect(recommended.page.total).toBe(overview.aggregates!.orderRecommended);
    expect(recommended.items.every((i) => i.replenishment.orderRecommended)).toBe(true);

    for (const risk of Object.keys(overview.aggregates!.byRisk)) {
      const r = await fc.listForecastItems(access, { risk: [risk], pageSize: 100 });
      expect(r.page.total, risk).toBe(overview.aggregates!.byRisk[risk]);
      expect(r.items.every((i) => i.risk === risk)).toBe(true);
    }
    const withDays = await fc.listForecastItems(access, { withDays: true, pageSize: 100 });
    expect(withDays.items.every((i) => i.daysOfSupply !== null)).toBe(true);
  });

  it("sorts by days of supply with unknown values last, in both directions", async () => {
    const { access } = await setupStore("Sắp xếp", 8);
    const asc = await fc.listForecastItems(access, { sort: "daysOfSupply", dir: "asc", pageSize: 100 });
    const known = asc.items.map((i) => i.daysOfSupply).filter((x): x is number => x !== null);
    expect(known).toEqual([...known].sort((x, y) => x - y));
    const firstNull = asc.items.findIndex((i) => i.daysOfSupply === null);
    if (firstNull >= 0) expect(asc.items.slice(firstNull).every((i) => i.daysOfSupply === null)).toBe(true);

    const desc = await fc.listForecastItems(access, { sort: "daysOfSupply", dir: "desc", pageSize: 100 });
    const knownDesc = desc.items.map((i) => i.daysOfSupply).filter((x): x is number => x !== null);
    expect(knownDesc).toEqual([...knownDesc].sort((x, y) => y - x));
  });

  it("sorts by risk in priority order (STOCKOUT first), not in the enum's declaration order", async () => {
    const { access } = await setupStore("Thứ tự rủi ro", 8);
    const order = ["STOCKOUT", "HIGH", "MEDIUM", "DEAD_STOCK", "OVERSTOCK", "NO_DATA", "OK"];
    const r = await fc.listForecastItems(access, { sort: "risk", pageSize: 100 });
    const ranks = r.items.map((i) => order.indexOf(i.risk));
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
  });

  it("a store never lists another store's products, even when searched by their SKU", async () => {
    const first = await setupStore("Cửa hàng một", 4, "MOT");
    const second = await setupStore("Cửa hàng hai", 4, "HAI");
    const listed = await fc.listForecastItems(second.access, { pageSize: 100 });
    expect(listed.page.total).toBe(4);
    expect(listed.items.some((i) => first.ids.some((x) => x.id === i.productId))).toBe(false);
    const crossSearch = await fc.listForecastItems(second.access, { q: first.ids[0]!.sku }); // "MOT-00" does not exist in store two
    expect(crossSearch.page.total).toBe(0);
    const db = getDb();
    expect(await db.forecastResult.count({ where: { storeId: second.store.id, productId: { in: first.ids.map((x) => x.id) } } })).toBe(0);
  });
});
