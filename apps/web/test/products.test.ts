import { describe, expect, it } from "vitest";
import { createProductSchema } from "@stockai/shared";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { createProduct, updateProduct } from "@/lib/server/services/products";
import { expectCode, makeProduct, makeStore, productInput } from "./factories";

describe("products", () => {
  it("SKU is unique within a store but reusable across stores", async () => {
    const a = await makeStore();
    const b = await makeStore();
    await makeProduct(a.owner, a.store.id, { sku: "COCA-330" });
    await expectCode(makeProduct(a.owner, a.store.id, { sku: "COCA-330" }), "SKU_TAKEN");
    const other = await makeProduct(b.owner, b.store.id, { sku: "COCA-330" });
    expect(other.sku).toBe("COCA-330");
  });

  it("barcode is unique within a store", async () => {
    const { store, owner } = await makeStore();
    await makeProduct(owner, store.id, { barcode: "8935049500100" });
    await expectCode(makeProduct(owner, store.id, { barcode: "8935049500100" }), "BARCODE_TAKEN");
  });

  it("stale versions are rejected (optimistic concurrency)", async () => {
    const { store, owner } = await makeStore();
    const p = await makeProduct(owner, store.id);
    const access = await requireStoreAccess(owner, store.id, "product.update");
    await updateProduct(access, p.id, 1, { leadDays: 3 });
    await expectCode(updateProduct(access, p.id, 1, { leadDays: 4 }), "VERSION_CONFLICT");
  });

  it("money and decimals round-trip as strings, never floats", async () => {
    const { store, owner } = await makeStore();
    const access = await requireStoreAccess(owner, store.id, "product.create");
    const p = await createProduct(access, productInput({ priceMinor: "9007199254740993", estimatedDailySales: "12.5" }));
    expect(p.priceMinor).toBe("9007199254740993");
    expect(p.estimatedDailySales).toBe("12.5");
  });

  it("validation rejects bad input before it reaches the database", () => {
    expect(createProductSchema.safeParse(productInput({ packSize: 0 })).success).toBe(false);
    expect(createProductSchema.safeParse(productInput({ minQty: 10, maxQty: 5 })).success).toBe(false);
    expect(createProductSchema.safeParse(productInput({ sku: "bad sku!" })).success).toBe(false);
    expect(createProductSchema.safeParse(productInput({ priceMinor: "12.5" })).success).toBe(false);
  });

  it("min > max is rejected on update against stored values", async () => {
    const { store, owner } = await makeStore();
    const p = await makeProduct(owner, store.id, { minQty: 5, maxQty: 50 });
    const access = await requireStoreAccess(owner, store.id, "product.update");
    await expectCode(updateProduct(access, p.id, 1, { minQty: 80 }), "VALIDATION_FAILED");
  });

  it("database constraints hold even if the app layer is bypassed", async () => {
    const { store } = await makeStore();
    await expect(
      getDb().product.create({ data: { storeId: store.id, sku: "RAW-1", name: "x", baseUnit: "cái", packSize: 0 } }),
    ).rejects.toThrow();
    await expect(
      getDb().product.create({ data: { storeId: store.id, sku: "RAW-2", name: "x", baseUnit: "cái", minQty: 9, maxQty: 1 } }),
    ).rejects.toThrow();
  });
});
