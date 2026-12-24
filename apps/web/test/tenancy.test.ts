import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listAudit } from "@/lib/server/services/audit";
import { listMembers, updateMember } from "@/lib/server/services/members";
import { getProduct, listProducts, updateProduct } from "@/lib/server/services/products";
import { listMyStores } from "@/lib/server/services/stores";
import { addMemberDirect, expectCode, makeProduct, makeStore } from "./factories";

describe("tenant isolation", () => {
  it("lists only stores the user is an active member of", async () => {
    const a = await makeStore("Store A");
    const b = await makeStore("Store B");
    const mine = await listMyStores(a.owner);
    expect(mine.map((s) => s.id)).toEqual([a.store.id]);
    expect(mine.map((s) => s.id)).not.toContain(b.store.id);
  });

  it("a user of store A cannot access store B at all (404, not 403)", async () => {
    const a = await makeStore();
    const b = await makeStore();
    for (const perm of ["store.read", "product.read", "product.create", "members.read", "audit.read"] as const) {
      await expectCode(requireStoreAccess(a.owner, b.store.id, perm), "NOT_FOUND");
    }
  });

  it("cannot read or edit another store's product even with its id", async () => {
    const a = await makeStore();
    const b = await makeStore();
    const bProduct = await makeProduct(b.owner, b.store.id);
    const aAccess = await requireStoreAccess(a.owner, a.store.id, "product.update");

    await expectCode(getProduct(aAccess, bProduct.id), "NOT_FOUND");
    await expectCode(updateProduct(aAccess, bProduct.id, 1, { name: "hijack" }), "NOT_FOUND");
    const list = await listProducts(aAccess, { limit: 100 });
    expect(list.items.find((p) => p.id === bProduct.id)).toBeUndefined();

    const bAccess = await requireStoreAccess(b.owner, b.store.id, "product.read");
    expect((await getProduct(bAccess, bProduct.id)).name).toBe("Coca-Cola 330ml");
  });

  it("cannot page into another store's products with a foreign cursor", async () => {
    const a = await makeStore();
    const b = await makeStore();
    const bProduct = await makeProduct(b.owner, b.store.id);
    const aAccess = await requireStoreAccess(a.owner, a.store.id, "product.read");
    await expectCode(listProducts(aAccess, { limit: 10, cursor: bProduct.id }), "BAD_REQUEST");
  });

  it("cannot change a membership that belongs to another store", async () => {
    const a = await makeStore();
    const b = await makeStore();
    await addMemberDirect(b.store.id, "STAFF");
    const bMembers = await listMembers(await requireStoreAccess(b.owner, b.store.id, "members.read"));
    const bStaff = bMembers.find((m) => m.role === "STAFF")!;
    const aAccess = await requireStoreAccess(a.owner, a.store.id, "members.manage");
    await expectCode(updateMember(aAccess, bStaff.id, { role: "MANAGER" }), "NOT_FOUND");
  });

  it("audit log only shows the store's own events", async () => {
    const a = await makeStore();
    const b = await makeStore();
    await makeProduct(b.owner, b.store.id);
    const { items } = await listAudit(await requireStoreAccess(a.owner, a.store.id, "audit.read"), { limit: 100 });
    expect(items.every((e) => e.resourceId !== b.store.id)).toBe(true);
    expect(items.map((e) => e.action)).toEqual(["store.create"]);
  });

  it("deactivated members lose access immediately", async () => {
    const { store } = await makeStore();
    const staff = await addMemberDirect(store.id, "STAFF", false);
    await expectCode(requireStoreAccess(staff, store.id, "store.read"), "NOT_FOUND");
  });

  it("malformed or unknown ids are a plain 404", async () => {
    const { owner } = await makeStore();
    await expectCode(requireStoreAccess(owner, "not-a-uuid", "store.read"), "NOT_FOUND");
    await expectCode(requireStoreAccess(owner, randomUUID(), "store.read"), "NOT_FOUND");
  });
});
