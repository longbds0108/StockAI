import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/lib/server/auth/actor";

const session = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/lib/server/auth/actor", () => ({ getActor: async () => session.actor }));

const movementsRoute = await import("@/app/api/v1/stores/[storeId]/inventory/movements/route");
const countsRoute = await import("@/app/api/v1/stores/[storeId]/inventory/counts/route");
const correctRoute = await import("@/app/api/v1/stores/[storeId]/inventory/movements/[movementId]/correct/route");
const listRoute = await import("@/app/api/v1/stores/[storeId]/inventory/route");
const itemRoute = await import("@/app/api/v1/stores/[storeId]/inventory/[productId]/route");
const { getDb } = await import("@/lib/server/db");
const { requireStoreAccess } = await import("@/lib/server/permissions/access");
const inv = await import("@/lib/server/services/inventory");
const { makeStore, makeProduct, addMemberDirect, expectCode } = await import("./factories");

const ORIGIN = "http://localhost:3000";
type Ctx<P> = { params: Promise<P> };
const ctx = <P extends object>(params: P): Ctx<P> => ({ params: Promise.resolve(params) });
const post = (path: string, body: unknown, key = randomUUID()) =>
  new Request(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key, origin: ORIGIN }, body: JSON.stringify(body) });
const get = (path: string) => new Request(`${ORIGIN}${path}`, { headers: { origin: ORIGIN } });

async function setup() {
  const { store, owner } = await makeStore("Ledger store");
  const product = await makeProduct(owner, store.id, { name: "Coca-Cola lon 330ml", safetyStock: 20 });
  const access = await requireStoreAccess(owner, store.id, "inventory.move");
  return { store, owner, product, access };
}

const balance = (productId: string, storeId: string) =>
  getDb().inventoryBalance.findUnique({ where: { productId_storeId: { productId, storeId } } });
const ledgerSum = async (productId: string, storeId: string) =>
  (await getDb().inventoryMovement.aggregate({ where: { productId, storeId }, _sum: { delta: true } }))._sum.delta ?? 0;

beforeEach(() => {
  session.actor = null;
});

describe("golden inventory flow (spec §12.1)", () => {
  it("opening 30, receive 48 then 24 gives 102; a replayed receipt changes nothing", async () => {
    const { store, owner, product } = await setup();
    session.actor = owner;
    const path = `/api/v1/stores/${store.id}/inventory/movements`;
    const c = ctx({ storeId: store.id });

    expect((await movementsRoute.POST(post(path, { productId: product.id, type: "OPENING", qty: 30 }), c)).status).toBe(201);
    const key = randomUUID();
    const r48 = await movementsRoute.POST(post(path, { productId: product.id, type: "RECEIPT", qty: 48 }, key), c);
    expect((await r48.json()).data.balanceAfter).toBe(78);
    const replay = await movementsRoute.POST(post(path, { productId: product.id, type: "RECEIPT", qty: 48 }, key), c);
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    const r24 = await movementsRoute.POST(post(path, { productId: product.id, type: "RECEIPT", qty: 24 }), c);
    expect((await r24.json()).data.balanceAfter).toBe(102);

    expect((await balance(product.id, store.id))?.onHand).toBe(102);
    expect(await ledgerSum(product.id, store.id)).toBe(102);
    expect(await getDb().inventoryMovement.count({ where: { productId: product.id } })).toBe(3);
    expect(await inv.reconcileStore(await requireStoreAccess(owner, store.id, "inventory.read"))).toEqual([]);

    const item = await (await itemRoute.GET(get(`/api/v1/stores/${store.id}/inventory/${product.id}`), ctx({ storeId: store.id, productId: product.id }))).json();
    expect(item.data.item).toMatchObject({ onHand: 102, version: 3, status: "OK" });
    expect(item.data.movements.map((m: { delta: number }) => m.delta)).toEqual([24, 48, 30]);
    expect(await getDb().auditEvent.count({ where: { storeId: store.id, action: "inventory.move" } })).toBe(3);
  });
});

describe("ledger rules", () => {
  it("rejects stock going negative and leaves no trace", async () => {
    const { store, product, access } = await setup();
    await expectCode(inv.recordMovement(access, { productId: product.id, type: "SALE", qty: 1 }), "INSUFFICIENT_STOCK");
    await inv.recordMovement(access, { productId: product.id, type: "OPENING", qty: 5 });
    await expectCode(inv.recordMovement(access, { productId: product.id, type: "SALE", qty: 6 }), "INSUFFICIENT_STOCK");
    expect((await inv.recordMovement(access, { productId: product.id, type: "SALE", qty: 5 })).balanceAfter).toBe(0);
    expect((await balance(product.id, store.id))?.onHand).toBe(0);
    expect(await getDb().inventoryMovement.count({ where: { productId: product.id } })).toBe(2);
  });

  it("records opening stock once, and only before any other movement", async () => {
    const a = await setup();
    await inv.recordMovement(a.access, { productId: a.product.id, type: "OPENING", qty: 10 });
    await expectCode(inv.recordMovement(a.access, { productId: a.product.id, type: "OPENING", qty: 10 }), "OPENING_EXISTS");

    const b = await setup();
    await inv.recordMovement(b.access, { productId: b.product.id, type: "RECEIPT", qty: 10 });
    await expectCode(inv.recordMovement(b.access, { productId: b.product.id, type: "OPENING", qty: 10 }), "OPENING_EXISTS");
  });

  it("the database refuses edits, deletes and wrong-signed rows", async () => {
    const { store, product, access } = await setup();
    const m = await inv.recordMovement(access, { productId: product.id, type: "OPENING", qty: 10 });
    const db = getDb();
    await expect(db.$executeRaw`UPDATE inventory_movements SET delta = 999 WHERE id = ${m.id}::uuid`).rejects.toThrow(/append-only/);
    await expect(db.$executeRaw`DELETE FROM inventory_movements WHERE id = ${m.id}::uuid`).rejects.toThrow(/append-only/);
    await expect(
      db.inventoryMovement.create({
        data: { storeId: store.id, productId: product.id, type: "SALE", delta: 5, balanceAfter: 15, happenedAt: new Date(), sourceType: "MANUAL", sourceId: randomUUID(), actorId: null },
      }),
    ).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE inventory_balances SET on_hand = -1 WHERE product_id = ${product.id}::uuid`).rejects.toThrow();
  });

  it("the same source line cannot be applied twice", async () => {
    const { store, product, access } = await setup();
    const sourceId = randomUUID();
    const entry = { storeId: store.id, productId: product.id, type: "RECEIPT" as const, delta: 7, sourceType: "IMPORT" as const, sourceId, sourceLine: 3, actorId: access.userId };
    await getDb().$transaction((tx) => inv.applyMovement(tx, entry));
    await expect(getDb().$transaction((tx) => inv.applyMovement(tx, entry))).rejects.toThrow();
    // the failed second attempt rolled back its balance update too
    expect((await balance(product.id, store.id))?.onHand).toBe(7);
  });

  it("validates input: zero, fractional, future dates, missing shrinkage reason", async () => {
    const { store, owner, product } = await setup();
    session.actor = owner;
    const path = `/api/v1/stores/${store.id}/inventory/movements`;
    const c = ctx({ storeId: store.id });
    for (const body of [
      { productId: product.id, type: "RECEIPT", qty: 0 },
      { productId: product.id, type: "RECEIPT", qty: 1.5 },
      { productId: product.id, type: "RECEIPT", qty: 1, happenedAt: new Date(Date.now() + 3_600_000).toISOString() },
      { productId: product.id, type: "SHRINKAGE", qty: 1 },
      { productId: product.id, type: "COUNT_ADJUSTMENT", qty: 1 },
    ]) {
      expect((await movementsRoute.POST(post(path, body), c)).status).toBe(422);
    }
  });
});

describe("counts", () => {
  it("first count becomes opening stock; later counts adjust; equal count records no movement", async () => {
    const { store, product, access } = await setup();
    const first = await inv.recordCount(access, { productId: product.id, countedQty: 30, expectedVersion: 0 });
    expect(first).toMatchObject({ status: "APPLIED", expectedQty: 0, movement: { type: "OPENING", delta: 30 } });
    const second = await inv.recordCount(access, { productId: product.id, countedQty: 27, expectedVersion: 1 });
    expect(second).toMatchObject({ status: "APPLIED", expectedQty: 30, movement: { type: "COUNT_ADJUSTMENT", delta: -3 } });
    const same = await inv.recordCount(access, { productId: product.id, countedQty: 27, expectedVersion: 2 });
    expect(same).toMatchObject({ status: "NO_CHANGE", movement: null });
    expect((await balance(product.id, store.id))).toMatchObject({ onHand: 27, version: 2 });
    expect((await balance(product.id, store.id))?.lastCountedAt).not.toBeNull();
  });

  it("a count based on stale stock is rejected instead of overwriting newer movements", async () => {
    const { store, product, access } = await setup();
    await inv.recordCount(access, { productId: product.id, countedQty: 30, expectedVersion: 0 });
    await inv.recordMovement(access, { productId: product.id, type: "SALE", qty: 4 }); // version 2, on hand 26
    await expectCode(inv.recordCount(access, { productId: product.id, countedQty: 30, expectedVersion: 1 }), "VERSION_CONFLICT");
    expect((await balance(product.id, store.id))?.onHand).toBe(26);
  });

  it("two counts racing on the same version: exactly one wins", async () => {
    const { store, product, access } = await setup();
    await inv.recordCount(access, { productId: product.id, countedQty: 10, expectedVersion: 0 });
    const results = await Promise.allSettled([
      inv.recordCount(access, { productId: product.id, countedQty: 12, expectedVersion: 1 }),
      inv.recordCount(access, { productId: product.id, countedQty: 8, expectedVersion: 1 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const b = await balance(product.id, store.id);
    expect([12, 8]).toContain(b?.onHand);
    expect(await ledgerSum(product.id, store.id)).toBe(b?.onHand);
  });
});

describe("concurrency", () => {
  it("parallel sales never oversell", async () => {
    const { store, product, access } = await setup();
    await inv.recordMovement(access, { productId: product.id, type: "OPENING", qty: 30 });
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => inv.recordMovement(access, { productId: product.id, type: "SALE", qty: 5 })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(6);
    expect((await balance(product.id, store.id))?.onHand).toBe(0);
    expect(await ledgerSum(product.id, store.id)).toBe(0);
  });
});

describe("corrections", () => {
  it("reverses a movement once, with a reason, by owner or manager only", async () => {
    const { store, owner, product, access } = await setup();
    await inv.recordMovement(access, { productId: product.id, type: "OPENING", qty: 30 });
    const wrong = await inv.recordMovement(access, { productId: product.id, type: "RECEIPT", qty: 480 });

    session.actor = await addMemberDirect(store.id, "STAFF");
    const path = `/api/v1/stores/${store.id}/inventory/movements/${wrong.id}/correct`;
    const c = ctx({ storeId: store.id, movementId: wrong.id });
    expect((await correctRoute.POST(post(path, { reason: "Nhập nhầm 480 thay vì 48" }), c)).status).toBe(403);

    session.actor = owner;
    const res = await correctRoute.POST(post(path, { reason: "Nhập nhầm 480 thay vì 48" }), c);
    expect(res.status).toBe(201);
    expect((await res.json()).data).toMatchObject({ type: "CORRECTION", delta: -480, balanceAfter: 30, correctsId: wrong.id });
    expect((await (await correctRoute.POST(post(path, { reason: "lần hai" }), c)).json()).error.code).toBe("ALREADY_CORRECTED");
    // the original row is untouched
    expect((await getDb().inventoryMovement.findUnique({ where: { id: wrong.id } }))?.delta).toBe(480);
  });

  it("a correction that would make stock negative is refused", async () => {
    const { product, access } = await setup();
    const receipt = await inv.recordMovement(access, { productId: product.id, type: "RECEIPT", qty: 10 });
    await inv.recordMovement(access, { productId: product.id, type: "SALE", qty: 8 });
    await expectCode(inv.correctMovement(access, receipt.id, "nhầm số"), "INSUFFICIENT_STOCK");
  });
});

describe("permissions and tenancy", () => {
  it("viewer reads but cannot move; staff can move and count; other stores see 404", async () => {
    const { store, owner, product } = await setup();
    const c = ctx({ storeId: store.id });
    const path = `/api/v1/stores/${store.id}/inventory/movements`;

    session.actor = await addMemberDirect(store.id, "VIEWER");
    expect((await listRoute.GET(get(`/api/v1/stores/${store.id}/inventory`), c)).status).toBe(200);
    expect((await movementsRoute.POST(post(path, { productId: product.id, type: "RECEIPT", qty: 1 }), c)).status).toBe(403);

    session.actor = await addMemberDirect(store.id, "STAFF");
    expect((await movementsRoute.POST(post(path, { productId: product.id, type: "RECEIPT", qty: 1 }), c)).status).toBe(201);
    expect((await countsRoute.POST(post(`/api/v1/stores/${store.id}/inventory/counts`, { productId: product.id, countedQty: 1, expectedVersion: 1 }), c)).status).toBe(201);

    // a different store's owner, even with the product id
    const other = await makeStore("Other");
    session.actor = other.owner;
    expect((await listRoute.GET(get(`/api/v1/stores/${store.id}/inventory`), c)).status).toBe(404);
    const oc = ctx({ storeId: other.store.id });
    const cross = await movementsRoute.POST(post(`/api/v1/stores/${other.store.id}/inventory/movements`, { productId: product.id, type: "RECEIPT", qty: 1 }), oc);
    expect(cross.status).toBe(404);
    expect((await balance(product.id, store.id))?.onHand).toBe(1);
    void owner;
  });
});

describe("list filters", () => {
  it("filters out, low, unknown and by barcode", async () => {
    const { store, owner, access } = await setup(); // Coca-Cola: no stock yet (unknown)
    const out = await makeProduct(owner, store.id, { name: "Bánh quy", safetyStock: 5 });
    const low = await makeProduct(owner, store.id, { name: "Sữa tươi", safetyStock: 10, barcode: "8934673000001" });
    await inv.recordMovement(access, { productId: out.id, type: "OPENING", qty: 3 });
    await inv.recordMovement(access, { productId: out.id, type: "SALE", qty: 3 });
    await inv.recordMovement(access, { productId: low.id, type: "OPENING", qty: 4 });
    const read = await requireStoreAccess(owner, store.id, "inventory.read");
    const names = async (filter: (typeof inv.INVENTORY_FILTERS)[number], barcode?: string) =>
      (await inv.listInventory(read, { limit: 50, filter, barcode })).items.map((i) => i.name);
    expect(await names("out")).toEqual(["Bánh quy"]);
    expect(await names("low")).toEqual(["Sữa tươi"]);
    expect(await names("unknown")).toEqual(["Coca-Cola lon 330ml"]);
    expect(await names("all", "8934673000001")).toEqual(["Sữa tươi"]);
  });
});

describe("property: random operation sequences keep the ledger consistent", () => {
  it("on_hand always equals Σdelta, is never negative, and matches a reference model", async () => {
    const { store, product, access } = await setup();
    let seed = 0x5eed;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    let model = 0;
    let version = 0;
    for (let i = 0; i < 60; i++) {
      const op = rnd(5);
      const qty = 1 + rnd(20);
      try {
        if (op === 0) {
          const r = await inv.recordCount(access, { productId: product.id, countedQty: qty, expectedVersion: version });
          if (r.status === "APPLIED") version++;
          model = qty;
          if (r.status === "NO_CHANGE" && version === 0) version = 1;
        } else {
          const type = (["RECEIPT", "SALE", "SHRINKAGE", "CUSTOMER_RETURN"] as const)[op - 1]!;
          await inv.recordMovement(access, { productId: product.id, type, qty, reason: type === "SHRINKAGE" ? "hỏng" : undefined });
          model += type === "RECEIPT" || type === "CUSTOMER_RETURN" ? qty : -qty;
          version++;
        }
      } catch (e) {
        expect((e as { code?: string }).code).toBe("INSUFFICIENT_STOCK");
      }
      const b = await balance(product.id, store.id);
      expect(b?.onHand ?? 0).toBe(model);
      expect(model).toBeGreaterThanOrEqual(0);
      if (b) expect(b.version).toBe(version);
    }
    expect(await ledgerSum(product.id, store.id)).toBe(model);
  });
});

describe("shared contract", () => {
  it("API movement types match the domain list", async () => {
    const shared = await import("@stockai/shared");
    const domain = await import("@stockai/domain");
    expect([...shared.MANUAL_MOVEMENT_TYPES].sort()).toEqual([...domain.MANUAL_MOVEMENT_TYPES].sort());
    for (const t of shared.MANUAL_MOVEMENT_TYPES) expect(domain.MOVEMENT_TYPES).toContain(t);
  });
});
