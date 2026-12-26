/**
 * Local-only stand-in for an email service: keeps the latest sign-in code per email in memory, so the developer can
 * read it on the page that asks for it. The page shows a code only to the browser that requested it (see
 * LOGIN_EMAIL_COOKIE). Never used outside APP_ENV=local.
 */
type Entry = { email: string; code: string; expires: Date };
const g = globalThis as unknown as { __stockaiDevMailbox?: Map<string, Entry> };
const box = (g.__stockaiDevMailbox ??= new Map());

export function putDevCode(entry: Entry) {
  box.set(entry.email, entry);
}

export function devCodeFor(email: string | undefined): Entry | null {
  if (!email) return null;
  const e = box.get(email.trim().toLowerCase());
  if (!e || e.expires.getTime() < Date.now()) return null;
  return e;
}
