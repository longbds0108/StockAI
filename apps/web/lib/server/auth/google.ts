import type { Account, Profile } from "next-auth";
import { getDb } from "../db";

/**
 * May this Google account come in (ADR-009, section 2.2)? One address is one account, so a first visit with Google can open
 * the account that a code by email made. That is safe only when Google itself runs the address (Gmail, or a Workspace
 * domain: the claim `hd`). Any other address was checked by Google once, and may belong to somebody else by now.
 * "use-code": the person proves the mailbox with a code instead.
 */
export async function googleMayEnter(account: Pick<Account, "provider" | "providerAccountId">, profile: Profile | undefined): Promise<"yes" | "unchecked" | "use-code"> {
  const db = getDb();
  const { provider, providerAccountId } = account;
  if (await db.account.findUnique({ where: { provider_providerAccountId: { provider, providerAccountId } }, select: { userId: true } })) return "yes";
  const email = profile?.email;
  if (!email || profile.email_verified !== true) return "unchecked";
  const known = await db.user.findUnique({ where: { email }, select: { emailVerified: true, accounts: { select: { provider: true } } } });
  if (!known) return "yes";
  if (known.accounts.length > 0) return "use-code";
  // an address that somebody typed into their store before invitations existed: nobody has ever signed in with it
  if (!known.emailVerified) return "yes";
  return /@gmail\.com$/i.test(email) || (typeof profile.hd === "string" && profile.hd !== "") ? "yes" : "use-code";
}
