import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { listAudit } from "@/lib/server/services/audit";
import { updateProduct } from "@/lib/server/services/products";
import { makeProduct, makeStore } from "./factories";

describe("audit log", () => {
  it("records store and product changes with before/after hashes", async () => {
    const { store, owner } = await makeStore();
    const p = await makeProduct(owner, store.id);
    await updateProduct(await requireStoreAccess(owner, store.id, "product.update"), p.id, 1, { name: "Renamed" });
    const { items } = await listAudit(await requireStoreAccess(owner, store.id, "audit.read"), { limit: 10 });
    // creating a product with forecast settings queues a settings refresh, which is audited too (M2 hardening)
    expect(items.map((e) => e.action)).toEqual(["product.update", "forecast.run_requested", "product.create", "store.create"]);
    const upd = items[0]!;
    expect(upd.actor?.id).toBe(owner.userId);
    expect(upd.beforeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(upd.afterHash).toMatch(/^[0-9a-f]{64}$/);
    expect(upd.beforeHash).not.toBe(upd.afterHash);
  });

  it("is append-only at the database level", async () => {
    const { store } = await makeStore();
    const ev = await getDb().auditEvent.findFirstOrThrow({ where: { storeId: store.id } });
    await expect(getDb().auditEvent.update({ where: { id: ev.id }, data: { action: "tampered" } })).rejects.toThrow(/append-only/);
    await expect(getDb().auditEvent.delete({ where: { id: ev.id } })).rejects.toThrow(/append-only/);
    await expect(getDb().$executeRawUnsafe(`TRUNCATE "audit_events"`)).rejects.toThrow(/append-only/);
  });

  it("only one OWNER membership can exist per store", async () => {
    const { store } = await makeStore();
    const other = await getDb().user.create({ data: { email: `second-owner-${Date.now()}@test.local` } });
    await expect(
      getDb().membership.create({ data: { storeId: store.id, userId: other.id, role: "OWNER" } }),
    ).rejects.toThrow();
  });
});
