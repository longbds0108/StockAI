import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const route = await import("@/app/api/v1/stores/[storeId]/sales/daily/route");
const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const inv = await import("@/lib/server/services/inventory");
const sales = await import("@/lib/server/services/sales");
const { makeStore, makeProduct, addMemberDirect, expectCode } = await import("./factories");

const ORIGIN = "http://localhost:3000";
const ctx = <P extends object>(params: P) => ({ params: Promise.resolve(params) });
const post = (storeId: string, body: unknown, key = randomUUID()) =>
  new Request(`${ORIGIN}/api/v1/stores/${storeId}/sales/daily`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, origin: ORIGIN }, body: JSON.stringify(body) });
const today = () => sales.storeToday("Asia/Ho_Chi_Minh");

async function setup() {
  const { store, owner } = await makeStore("Sales store");
  const a = await makeProduct(owner, store.id, { sku: "A1", name: "Coca" });
  const b = await makeProduct(owner, store.id, { sku: "B1", name: "Mì" });
  const access = await requireStoreAccess(owner, store.id, "inventory.move");
  await inv.recordMovement(access, { productId: a.id, type: "OPENING", qty: 20 });
  await inv.recordMovement(access, { productId: b.id, type: "OPENING", qty: 5 });
  session.actor = owner;
  return { store, owner, a, b, access };
}

beforeEach(() => {
  session.actor = null;
});

describe("daily sales without POS", () => {
  it("records the day and deducts stock in one transaction; replay is idempotent", async () => {
    const { store, a, b, access } = await setup();
    const body = { date: today(), deductStock: true, lines: [{ productId: a.id, qty: 7 }, { productId: b.id, qty: 0 }] };
    const key = randomUUID();
    const res = await route.POST(post(store.id, body, key), ctx({ storeId: store.id }));
    expect(res.status).toBe(201);
    expect((await res.json()).data).toMatchObject({ recorded: 2, movements: 1 });
    expect((await inv.getInventoryItem(access, a.id)).onHand).toBe(13);
    expect((await inv.getInventoryItem(access, b.id)).onHand).toBe(5);
    const rows = await getDb().dailySale.findMany({ where: { storeId: store.id }, orderBy: { qty: "asc" } });
    expect(rows.map((r) => [r.qty, r.source])).toEqual([[0, "MANUAL"], [7, "MANUAL"]]);

    const replay = await route.POST(post(store.id, body, key), ctx({ storeId: store.id }));
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect((await inv.getInventoryItem(access, a.id)).onHand).toBe(13);

    // the same day again (new key) is refused, not overwritten
    const again = await route.POST(post(store.id, body), ctx({ storeId: store.id }));
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("DAILY_SALE_EXISTS");
    expect(await inv.reconcileStore(access)).toEqual([]);
  });

  it("all or nothing when one product lacks stock", async () => {
    const { store, a, b, access } = await setup();
    const res = await route.POST(post(store.id, { date: today(), deductStock: true, lines: [{ productId: a.id, qty: 2 }, { productId: b.id, qty: 6 }] }), ctx({ storeId: store.id }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "INSUFFICIENT_STOCK", details: { product: "Mì" } });
    expect((await inv.getInventoryItem(access, a.id)).onHand).toBe(20);
    expect(await getDb().dailySale.count({ where: { storeId: store.id } })).toBe(0);
  });

  it("history-only entry leaves stock alone; dates are bounded", async () => {
    const { a, access } = await setup();
    await sales.recordDailySales(access, { date: today(), deductStock: false, lines: [{ productId: a.id, qty: 3 }] });
    expect((await inv.getInventoryItem(access, a.id)).onHand).toBe(20);
    await expectCode(sales.recordDailySales(access, { date: "2099-01-01", deductStock: false, lines: [{ productId: a.id, qty: 1 }] }), "VALIDATION_FAILED");
    await expectCode(sales.recordDailySales(access, { date: "2020-01-01", deductStock: false, lines: [{ productId: a.id, qty: 1 }] }), "VALIDATION_FAILED");
  });

  it("two submissions of the same day at once: one wins, stock moves once", async () => {
    const { a, access } = await setup();
    const input = { date: today(), deductStock: true, lines: [{ productId: a.id, qty: 3 }] };
    const results = await Promise.allSettled([sales.recordDailySales(access, input), sales.recordDailySales(access, input)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: "DAILY_SALE_EXISTS" });
    expect(await getDb().dailySale.count({ where: { productId: a.id, source: "MANUAL" } })).toBe(1);
    expect((await getDb().inventoryBalance.findUniqueOrThrow({ where: { productId_storeId: { productId: a.id, storeId: access.storeId } } })).onHand).toBe(17);
  });

  it("enforces RBAC and tenancy", async () => {
    const { store, a } = await setup();
    session.actor = await addMemberDirect(store.id, "VIEWER");
    expect((await route.POST(post(store.id, { date: today(), deductStock: false, lines: [{ productId: a.id, qty: 1 }] }), ctx({ storeId: store.id }))).status).toBe(403);
    const other = await makeStore("Other");
    session.actor = other.owner;
    expect((await route.POST(post(store.id, { date: today(), deductStock: false, lines: [{ productId: a.id, qty: 1 }] }), ctx({ storeId: store.id }))).status).toBe(404);
    // a product from another store, sent to your own store
    expect((await route.POST(post(other.store.id, { date: today(), deductStock: false, lines: [{ productId: a.id, qty: 1 }] }), ctx({ storeId: other.store.id }))).status).toBe(422);
    session.actor = await addMemberDirect(store.id, "STAFF");
    expect((await route.POST(post(store.id, { date: today(), deductStock: true, lines: [{ productId: a.id, qty: 1 }] }), ctx({ storeId: store.id }))).status).toBe(201);
  });
});
