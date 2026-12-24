/**
 * Local-only stand-in for an email service: keeps the latest magic link per email in memory
 * so the developer can open it from the "check your email" page. The page shows a link only
 * to the browser that requested it (see DEV_LOGIN_COOKIE). Never used outside APP_ENV=local.
 */
type Entry = { email: string; url: string; expires: Date };
const g = globalThis as unknown as { __stockaiDevMailbox?: Map<string, Entry> };
const box = (g.__stockaiDevMailbox ??= new Map());

export const DEV_LOGIN_COOKIE = "stockai_dev_login";

export function putDevLink(entry: Entry) {
  box.set(entry.email, entry);
}

export function devLinkFor(email: string | undefined): Entry | null {
  if (!email) return null;
  const e = box.get(email.trim().toLowerCase());
  if (!e || e.expires.getTime() < Date.now()) return null;
  return e;
}
