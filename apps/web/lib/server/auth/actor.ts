import { AppError } from "@stockai/shared";
import { auth } from "./auth";

/** `signedInAt`: when this browser session began, not when it was last used */
export type Actor = { userId: string; email: string | null; signedInAt?: Date | null };

/** The signed-in user, or null. Server-side session lookup (database sessions). */
export async function getActor(): Promise<Actor | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  const at = (session as { signedInAt?: string }).signedInAt;
  return { userId: id, email: session.user?.email ?? null, signedInAt: at ? new Date(at) : null };
}

/** Sessions last 30 days; a decision about money needs a person who signed in on this device not long ago (specification 7). */
export const RECENT_SIGN_IN_MS = 12 * 60 * 60 * 1000;
export function requireRecentSignIn(actor: Actor) {
  if (!actor.signedInAt || Date.now() - actor.signedInAt.getTime() > RECENT_SIGN_IN_MS) {
    throw new AppError("REAUTH_REQUIRED", "Sign in again before you approve this");
  }
}
