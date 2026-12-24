/**
 * Auth.js lets a signed-out visitor register a passkey for any email that has no account yet,
 * without proving they own that email. That enables account pre-hijacking: the real owner
 * later signs in by email and lands in an account whose passkey the attacker holds.
 *
 * Rule: signed-out requests may only *authenticate* with a discoverable passkey.
 * Adding a passkey requires an existing session (Settings → Security).
 */
export function passkeyRequestAllowed(input: { pathname: string; searchParams: URLSearchParams; formAction?: string | null; signedIn: boolean }) {
  const { pathname, searchParams, formAction, signedIn } = input;
  if (signedIn) return true;
  if (pathname.includes("/webauthn-options/")) {
    // no email lookups either: that would reveal whether an account exists
    return searchParams.get("action") === "authenticate" && !searchParams.has("email");
  }
  if (pathname.endsWith("/callback/passkey")) return formAction !== "register";
  return true;
}
