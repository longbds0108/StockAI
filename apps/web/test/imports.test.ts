import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const previewRoute = await import("@/app/api/v1/stores/[storeId]/imports/preview/route");
const applyRoute = await import("@/app/api/v1/stores/[storeId]/imports/route");
const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const imp = await import("@/lib/server/services/imports");
const inv = await import("@/lib/server/services/inventory");
const { makeStore, makeProduct, addMemberDirect, expectCode } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });
const post = (path: string, body: unknown, key = randomUUID()) =>
  new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, origin: ORIGIN }, body: JSON.stringify(body) });

const PRODUCTS_CSV = [
  "sku,name,barcode,base_unit,pack_size,opening_qty,estimated_daily_sales,lead_days,safety_stock,price_usdc",
  'COCA-330,"Coca-Cola lon 330ml",8934588012228,lon,24,30,"12,5",2,20,"1,25"',
  "HH-01,Mì Hảo Hảo tôm chua cay,,gói,30,0,,1,30,4",
  "AQ-500,Nước suối Aquafina 500ml,,chai,24,,,,,",
].join("\r\n");

async function owner() {
  const { store, owner } = await makeStore("Import store", { locale: "vi-VN" });
  session.actor = owner;
  const access = await requireStoreAccess(owner, store.id, "import.run");
  return { store, owner, access };
}

beforeEach(() => {
  session.actor = null;
});

describe("product CSV", () => {
  it("previews without writing, then applies in one batch with opening stock in the ledger", async () => {
    const { store, access } = await owner();
    const input = { kind: "PRODUCTS" as const, fileName: "san-pham.csv", content: PRODUCTS_CSV };

    const res = await previewRoute.POST(post(`/api/v1/stores/${store.id}/imports/preview`, input), ctx({ storeId: store.id }));
    expect(res.status).toBe(200);
    const preview = (await res.json()).data as Awaited<ReturnType<typeof imp.previewImport>>;
    expect(preview.summary).toEqual({ total: 3, create: 3, skip: 0, error: 0 });
    expect(preview.columns.every((c) => c.field)).toBe(true);
    expect(await getDb().product.count({ where: { storeId: store.id } })).toBe(0);

    const applied = await applyRoute.POST(post(`/api/v1/stores/${store.id}/imports`, input), ctx({ storeId: store.id }));
    expect(applied.status).toBe(201);
    const result = (await applied.json()).data;
    expect(result).toMatchObject({ created: 3, skipped: 0, total: 3 });

    const coca = await getDb().product.findFirstOrThrow({ where: { storeId: store.id, sku: "COCA-330" } });
    expect(coca).toMatchObject({ name: "Coca-Cola lon 330ml", barcode: "8934588012228", packSize: 24, leadDays: 2, safetyStock: 20, priceMinor: 1_250_000n, priceCurrency: "USDC" });
    expect(coca.estimatedDailySales?.toString()).toBe("12.5");
    const item = await inv.getInventoryItem(access, coca.id);
    expect(item).toMatchObject({ onHand: 30, status: "OK", stale: true, lastCountedAt: null });
    const [m] = (await inv.listMovements(access, coca.id, { limit: 5 })).items;
    expect(m).toMatchObject({ type: "OPENING", delta: 30, sourceType: "IMPORT", sourceId: result.batchId, sourceLine: 2 });

    // opening_qty 0 → a known zero, not "unknown"; blank → unknown
    const hh = await getDb().product.findFirstOrThrow({ where: { storeId: store.id, sku: "HH-01" } });
    expect((await inv.getInventoryItem(access, hh.id)).status).toBe("OUT");
    const aq = await getDb().product.findFirstOrThrow({ where: { storeId: store.id, sku: "AQ-500" } });
    expect(aq).toMatchObject({ packSize: 24, leadDays: 1, safetyStock: 0, barcode: null, priceMinor: null });
    expect((await inv.getInventoryItem(access, aq.id)).status).toBe("UNKNOWN");

    expect(await inv.reconcileStore(access)).toEqual([]);
    const audits = await getDb().auditEvent.groupBy({ by: ["action"], where: { storeId: store.id }, _count: true });
    expect(Object.fromEntries(audits.map((a) => [a.action, a._count]))).toMatchObject({ "product.create": 3, "import.apply": 1 });
  });

  it("a file with prices in dong (the old template) is refused line by line, never read as USDC", async () => {
    const { store, access } = await owner();
    const old = { kind: "PRODUCTS" as const, fileName: "cu.csv", content: "sku,name,base_unit,price_vnd\nA,A,lon,10.000\nB,B,lon," };
    const r = await imp.previewImport(access, old);
    expect(r.rows.map((x) => x.status)).toEqual(["ERROR", "CREATE"]);
    expect(r.rows[0]!.messages[0]).toContain("USDC");
    await expectCode(imp.applyImport(access, old), "IMPORT_INVALID");
    expect(await getDb().product.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("refuses the same file twice and replays the same request", async () => {
    const { store } = await owner();
    const input = { kind: "PRODUCTS" as const, fileName: "a.csv", content: PRODUCTS_CSV };
    const key = randomUUID();
    const first = await applyRoute.POST(post(`/api/v1/stores/${store.id}/imports`, input, key), ctx({ storeId: store.id }));
    expect(first.status).toBe(201);
    const replay = await applyRoute.POST(post(`/api/v1/stores/${store.id}/imports`, input, key), ctx({ storeId: store.id }));
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    // same bytes under another name, new key: still the same file
    const again = await applyRoute.POST(post(`/api/v1/stores/${store.id}/imports`, { ...input, fileName: "b.csv" }), ctx({ storeId: store.id }));
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("IMPORT_DUPLICATE");
    expect(await getDb().product.count({ where: { storeId: store.id } })).toBe(3);
    expect(await getDb().importBatch.count({ where: { storeId: store.id } })).toBe(1);
  });

  it("skips existing SKUs without overwriting and reports row errors", async () => {
    const { store, owner: o, access } = await owner();
    const existing = await makeProduct(o, store.id, { sku: "COCA-330", name: "Tên cũ", safetyStock: 5 });
    const content = [
      "SKU;Tên sản phẩm;Đơn vị;Tồn đầu",
      "COCA-330;Tên mới;lon;99",
      "BAD SKU;x;lon;1",
      "NEW-1;;gói;-3",
      "NEW-2;Bánh;gói;1",
      "NEW-2;Bánh trùng;gói;1",
      "=cmd;Formula;gói;",
    ].join("\n");
    const preview = await imp.previewImport(access, { kind: "PRODUCTS", fileName: "x.csv", content });
    expect(preview.delimiter).toBe(";");
    const byLine = Object.fromEntries(preview.rows.map((r) => [r.line, r]));
    expect(byLine[2]).toMatchObject({ status: "SKIP" });
    expect(byLine[3]!.status).toBe("ERROR");
    expect(byLine[4]!.messages.join(" ")).toMatch(/Tên sản phẩm bắt buộc/);
    expect(byLine[4]!.messages.join(" ")).toMatch(/Tồn đầu/);
    expect(byLine[5]!.status).toBe("CREATE");
    expect(byLine[6]!.messages).toContain("SKU trùng với dòng 5 trong file");
    expect(byLine[7]!.status).toBe("ERROR");
    expect(preview.summary).toEqual({ total: 6, create: 1, skip: 1, error: 4 });

    // any error blocks the whole file; nothing is written
    await expectCode(imp.applyImport(access, { kind: "PRODUCTS", fileName: "x.csv", content }), "IMPORT_INVALID");
    expect(await getDb().product.count({ where: { storeId: store.id } })).toBe(1);
    const kept = await getDb().product.findUniqueOrThrow({ where: { id: existing.id } });
    expect(kept).toMatchObject({ name: "Tên cũ", safetyStock: 5 });
    expect(await getDb().importBatch.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("rejects unreadable files with a clear reason", async () => {
    const { access } = await owner();
    const run = (content: string) => imp.previewImport(access, { kind: "PRODUCTS", fileName: "f.csv", content });
    await expect(run("name,unit\nx,y")).rejects.toMatchObject({ code: "IMPORT_INVALID", details: { fileError: "MISSING_COLUMNS", missing: ["sku"] } });
    await expect(run("sku,name,base_unit\nA,\uFFFD,lon")).rejects.toMatchObject({ details: { fileError: "NOT_UTF8" } });
    await expect(run('sku,name,base_unit\nA,"open,lon')).rejects.toMatchObject({ details: { fileError: "UNTERMINATED_QUOTE" } });
    await expect(run("sku,ma_sku,name,base_unit\n1,2,3,4")).rejects.toMatchObject({ details: { fileError: "COLUMN_TWICE" } });
    await expect(run("sku,name,base_unit\n" + "x".repeat(1024 * 1024))).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    const many = "sku,name,base_unit\n" + Array.from({ length: 2001 }, (_, i) => `S${i},n,u`).join("\n");
    await expect(run(many)).rejects.toMatchObject({ details: { fileError: "TOO_MANY_ROWS" } });
  });
});

describe("sales CSV", () => {
  it("imports history without moving stock and never overwrites a day", async () => {
    const { store, owner: o, access } = await owner();
    const p = await makeProduct(o, store.id, { sku: "COCA-330" });
    await inv.recordMovement(access, { productId: p.id, type: "OPENING", qty: 50 });
    const content = ["sku,date,qty,source,stockout_flag", "COCA-330,2026-12-20,12,,0", "COCA-330,21/12/2026,0,POS,có"].join("\n");

    const result = await imp.applyImport(access, { kind: "SALES", fileName: "ban.csv", content });
    expect(result).toMatchObject({ created: 2, skipped: 0 });
    const sales = await getDb().dailySale.findMany({ where: { storeId: store.id }, orderBy: { date: "asc" } });
    expect(sales.map((s) => [s.date.toISOString().slice(0, 10), s.qty, s.source, s.stockoutFlag, s.snapshotVersion])).toEqual([
      ["2026-12-20", 12, "CSV", false, 1],
      ["2026-12-21", 0, "POS", true, 1],
    ]);
    expect(sales[0]!.provenance).toBe("csv:ban.csv:line 2");
    expect((await inv.getInventoryItem(access, p.id)).onHand).toBe(50);

    // a second file with the same day is skipped, a new day is added
    const next = ["sku,date,qty", "COCA-330,2026-12-20,99", "COCA-330,2026-12-22,7"].join("\n");
    const preview = await imp.previewImport(access, { kind: "SALES", fileName: "ban2.csv", content: next });
    expect(preview.rows.map((r) => r.status)).toEqual(["SKIP", "CREATE"]);
    await imp.applyImport(access, { kind: "SALES", fileName: "ban2.csv", content: next });
    const day20 = await getDb().dailySale.findMany({ where: { storeId: store.id, date: new Date("2026-12-20T00:00:00Z") } });
    expect(day20.map((d) => d.qty)).toEqual([12]);
  });

  it("validates sku, date, qty, source and flags", async () => {
    const { store, owner: o, access } = await owner();
    await makeProduct(o, store.id, { sku: "A1" });
    const content = [
      "sku,date,qty,source,stockout_flag",
      "NOPE,2026-12-01,1,,",
      "A1,2099-01-01,1,,",
      "A1,31/02/2026,1,,",
      "A1,2026-12-01,-2,,",
      "A1,2026-12-01,1,INFERRED,",
      "A1,2026-12-02,1,,maybe",
      "A1,2026-12-03,1,,",
      "A1,2026-12-03,2,csv,",
    ].join("\n");
    const preview = await imp.previewImport(access, { kind: "SALES", fileName: "s.csv", content });
    expect(preview.rows.map((r) => r.status)).toEqual(["ERROR", "ERROR", "ERROR", "ERROR", "ERROR", "ERROR", "CREATE", "ERROR"]);
    expect(preview.rows[0]!.messages[0]).toMatch(/Không có SKU/);
    expect(preview.rows[1]!.messages[0]).toMatch(/tương lai/);
    expect(preview.rows[7]!.messages[0]).toMatch(/dòng 8/);
  });

  it("keeps sales history append-only in the database", async () => {
    const { store, owner: o, access } = await owner();
    await makeProduct(o, store.id, { sku: "A1" });
    await imp.applyImport(access, { kind: "SALES", fileName: "s.csv", content: "sku,date,qty\nA1,2026-12-01,3" });
    await expect(getDb().dailySale.updateMany({ where: { storeId: store.id }, data: { qty: 4 } })).rejects.toThrow(/append-only/);
    await expect(getDb().dailySale.deleteMany({ where: { storeId: store.id } })).rejects.toThrow(/append-only/);
    await expect(getDb().importBatch.deleteMany({ where: { storeId: store.id } })).rejects.toThrow(/append-only/);
    // sale_amounts references this table, so a plain TRUNCATE already stops at the foreign key; CASCADE gets past it and must meet the trigger
    await expect(getDb().$executeRawUnsafe(`TRUNCATE "daily_sales"`)).rejects.toThrow(/foreign key/);
    await expect(getDb().$executeRawUnsafe(`TRUNCATE "daily_sales" CASCADE`)).rejects.toThrow(/append-only/);
    expect(await getDb().dailySale.count({ where: { storeId: store.id } })).toBe(1);
  });
});

describe("permissions and tenancy", () => {
  it("viewer cannot import; staff can; another store's member gets 404", async () => {
    const { store } = await owner();
    const viewer = await addMemberDirect(store.id, "VIEWER");
    const staff = await addMemberDirect(store.id, "STAFF");
    const input = { kind: "PRODUCTS", fileName: "p.csv", content: PRODUCTS_CSV };

    session.actor = viewer;
    const v = await previewRoute.POST(post(`/api/v1/stores/${store.id}/imports/preview`, input), ctx({ storeId: store.id }));
    expect(v.status).toBe(403);

    const other = await makeStore("Other");
    session.actor = other.owner;
    const x = await applyRoute.POST(post(`/api/v1/stores/${store.id}/imports`, input), ctx({ storeId: store.id }));
    expect(x.status).toBe(404);

    session.actor = staff;
    const s = await applyRoute.POST(post(`/api/v1/stores/${store.id}/imports`, input), ctx({ storeId: store.id }));
    expect(s.status).toBe(201);
    // products land only in the target store
    expect(await getDb().product.count({ where: { storeId: other.store.id } })).toBe(0);
  });

  it("validates the request body", async () => {
    const { store } = await owner();
    const bad = await previewRoute.POST(post(`/api/v1/stores/${store.id}/imports/preview`, { kind: "ORDERS", fileName: "", content: "" }), ctx({ storeId: store.id }));
    expect(bad.status).toBe(422);
  });
});
