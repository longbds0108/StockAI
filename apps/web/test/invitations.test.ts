import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/server/db";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { answerInvitation, cancelInvitation, listInvitations, listMyInvitations } from "@/lib/server/services/invitations";
import { addMember, listMembers } from "@/lib/server/services/members";
import { listMyStores } from "@/lib/server/services/stores";
import { addMemberDirect, expectCode, makeStore, makeUser } from "./factories";

/** Nobody is put into a store by somebody who only knows their email address: the person is asked first. */
const DAY = 86_400_000;
async function owned(name?: string) {
  const { store, owner } = await makeStore(name);
  return { store, owner, access: await requireStoreAccess(owner, store.id, "members.manage") };
}
const newEmail = () => `invited-${randomUUID()}@test.local`;
const actions = async (storeId: string) => (await getDb().auditEvent.findMany({ where: { storeId, action: { startsWith: "member." } }, orderBy: { at: "asc" } })).map((e) => [e.action, e.actorId]);
afterEach(() => void vi.useRealTimers());

describe("invitations to a store", () => {
  it("inviting an address makes no account, no membership, and tells nothing about the person", async () => {
    const { access } = await owned();
    const email = newEmail();
    const known = await makeUser("known");
    await getDb().user.update({ where: { id: known.userId }, data: { name: "Real Name" } });
    const a = await addMember(access, { email, role: "STAFF" });
    const b = await addMember(access, { email: known.email!, role: "STAFF" });
    expect(await getDb().user.count({ where: { email } })).toBe(0);
    // the same answer for an address with an account and for one without
    expect(Object.keys((b as { invitation: object }).invitation)).toEqual(Object.keys((a as { invitation: object }).invitation));
    expect(JSON.stringify([b, await listMembers(access), await listInvitations(access)])).not.toContain("Real Name");
    expect(await listMembers(access)).toHaveLength(1);
    expect(await listMyStores(known)).toEqual([]);
    await expectCode(requireStoreAccess(known, access.storeId, "store.read"), "NOT_FOUND");
  });

  it("the person joins with the role they were offered, once", async () => {
    const { store, owner, access } = await owned("Corner shop");
    const person = await makeUser("person");
    await addMember(access, { email: person.email!, role: "STAFF" });
    // asked again before the answer: still one invitation, with the last role
    await addMember(access, { email: person.email!, role: "MANAGER" });
    const mine = await listMyInvitations(person);
    expect(mine).toMatchObject([{ storeName: "Corner shop", role: "MANAGER", invitedBy: owner.email }]);
    expect(await answerInvitation(person, mine[0]!.id, "ACCEPT")).toEqual({ storeId: store.id, storeName: "Corner shop", joined: true });
    expect(await listMyStores(person)).toMatchObject([{ id: store.id, role: "MANAGER" }]);
    expect(await listMyInvitations(person)).toEqual([]);
    expect(await listInvitations(access)).toEqual([]);
    await expectCode(answerInvitation(person, mine[0]!.id, "ACCEPT"), "NOT_FOUND");
    await expectCode(addMember(access, { email: person.email!, role: "STAFF" }), "ALREADY_MEMBER");
    expect(await actions(store.id)).toEqual([["member.invite", owner.userId], ["member.invite", owner.userId], ["member.join", person.userId]]);
  });

  it("only the invited person can answer, and no answer, a refusal, a cancellation and the end all leave them outside", async () => {
    const { store, access } = await owned();
    const person = await makeUser("person");
    const stranger = await makeUser("stranger");
    const invite = async () => {
      await addMember(access, { email: person.email!, role: "STAFF" });
      return (await listMyInvitations(person))[0]!.id;
    };
    let id = await invite();
    await expectCode(answerInvitation(stranger, id, "ACCEPT"), "NOT_FOUND");
    await expectCode(answerInvitation({ ...person, email: null }, id, "ACCEPT"), "NOT_FOUND");
    await expectCode(answerInvitation(person, "not-an-id", "ACCEPT"), "NOT_FOUND");
    expect(await answerInvitation(person, id, "DECLINE")).toMatchObject({ joined: false });
    await expectCode(answerInvitation(person, id, "ACCEPT"), "NOT_FOUND");

    id = await invite();
    const other = await owned();
    await expectCode(cancelInvitation(other.access, id), "NOT_FOUND");
    await cancelInvitation(access, id);
    await expectCode(answerInvitation(person, id, "ACCEPT"), "NOT_FOUND");

    id = await invite();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 15 * DAY });
    expect(await listMyInvitations(person)).toEqual([]);
    await expectCode(answerInvitation(person, id, "ACCEPT"), "NOT_FOUND");
    expect(await getDb().membership.count({ where: { storeId: store.id, userId: person.userId } })).toBe(0);
  });

  it("somebody who was in the store and was turned off comes back at once: they agreed before", async () => {
    const { store, access } = await owned();
    const back = await addMemberDirect(store.id, "STAFF", false);
    expect(await addMember(access, { email: back.email!, role: "MANAGER" })).toMatchObject({ member: { role: "MANAGER", active: true } });
  });

  it("one person cannot invite without end", async () => {
    const { access } = await owned();
    for (let i = 0; i < 20; i++) await addMember(access, { email: newEmail(), role: "VIEWER" });
    await expectCode(addMember(access, { email: newEmail(), role: "VIEWER" }), "RATE_LIMITED");
  });
});
