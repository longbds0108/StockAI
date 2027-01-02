import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess, type StoreAccess } from "@/lib/server/permissions/access";
import { answerInvitation, listMyInvitations } from "@/lib/server/services/invitations";
import { addMember, listMembers, updateMember } from "@/lib/server/services/members";
import { createProduct, updateProduct } from "@/lib/server/services/products";
import { addMemberDirect, expectCode, makeProduct, makeStore, productInput } from "./factories";

/** the owner invites, and the person signs in and accepts (test/invitations.test.ts) */
async function join(access: StoreAccess, email: string, role: "STAFF") {
  await addMember(access, { email, role });
  const user = await getDb().user.upsert({ where: { email }, update: {}, create: { email } });
  const person = { userId: user.id, email };
  await answerInvitation(person, (await listMyInvitations(person))[0]!.id, "ACCEPT");
  return (await listMembers(access)).find((m) => m.userId === user.id)!;
}

describe("role-based access", () => {
  it("staff can add products but cannot edit product metadata", async () => {
    const { store, owner } = await makeStore();
    const staff = await addMemberDirect(store.id, "STAFF");
    const p = await createProduct(await requireStoreAccess(staff, store.id, "product.create"), productInput());
    expect(p.version).toBe(1);
    await expectCode(requireStoreAccess(staff, store.id, "product.update"), "FORBIDDEN");
    const ownerAccess = await requireStoreAccess(owner, store.id, "product.update");
    expect((await updateProduct(ownerAccess, p.id, 1, { name: "Pepsi 330ml" })).version).toBe(2);
  });

  it("manager can edit products but not manage members or read the audit log", async () => {
    const { store, owner } = await makeStore();
    const manager = await addMemberDirect(store.id, "MANAGER");
    const p = await makeProduct(owner, store.id);
    const access = await requireStoreAccess(manager, store.id, "product.update");
    expect((await updateProduct(access, p.id, 1, { safetyStock: 30 })).safetyStock).toBe(30);
    await expectCode(requireStoreAccess(manager, store.id, "members.manage"), "FORBIDDEN");
    await expectCode(requireStoreAccess(manager, store.id, "audit.read"), "FORBIDDEN");
    await expectCode(requireStoreAccess(manager, store.id, "store.update"), "FORBIDDEN");
  });

  it("viewer is read-only", async () => {
    const { store } = await makeStore();
    const viewer = await addMemberDirect(store.id, "VIEWER");
    await requireStoreAccess(viewer, store.id, "product.read");
    await expectCode(requireStoreAccess(viewer, store.id, "product.create"), "FORBIDDEN");
    await expectCode(requireStoreAccess(viewer, store.id, "members.read"), "FORBIDDEN");
  });

  it("only the owner adds members, and the owner membership cannot be changed", async () => {
    const { store, owner } = await makeStore();
    const access = await requireStoreAccess(owner, store.id, "members.manage");
    const m = await join(access, "new.staff@test.local", "STAFF");
    expect(m.role).toBe("STAFF");
    await expectCode(addMember(access, { email: "new.staff@test.local", role: "VIEWER" }), "ALREADY_MEMBER");

    const ownerRow = (await listMembers(access)).find((x) => x.role === "OWNER")!;
    await expectCode(updateMember(access, ownerRow.id, { role: "STAFF" }), "FORBIDDEN");
    await expectCode(updateMember(access, ownerRow.id, { active: false }), "FORBIDDEN");
  });

  it("a deactivated member can be re-added with a new role", async () => {
    const { store, owner } = await makeStore();
    const access = await requireStoreAccess(owner, store.id, "members.manage");
    const m = await join(access, "returning@test.local", "STAFF");
    await updateMember(access, m.id, { active: false });
    const again = await addMember(access, { email: "returning@test.local", role: "MANAGER" });
    expect((again as { member: object }).member).toMatchObject({ id: m.id, role: "MANAGER", active: true });
  });
});
