import { auth } from "./auth";

export type Actor = { userId: string; email: string | null };

/** The signed-in user, or null. Server-side session lookup (database sessions). */
export async function getActor(): Promise<Actor | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  return { userId: id, email: session.user?.email ?? null };
}
