import { cookies } from "next/headers";
import { emailEnabled, getEnv } from "../env";
import { CODE_LIFE_S, signIn } from "./auth";
import { LOGIN_EMAIL_COOKIE } from "./email-code";

/** Sends a sign-in code and returns the page to go to. Never says whether an account exists. */
export async function requestCode(raw: string): Promise<string> {
  const email = raw.normalize("NFKC").trim().toLowerCase();
  if (!emailEnabled() || !/^[^\s@"<>,;]+@[^\s@"<>,;]+$/.test(email)) return "/login?error=EmailSignin";
  const target = await signIn("email", { email, redirectTo: "/app", redirect: false });
  // Auth.js points at its own /api/auth/verify-request handler; go straight to our page instead,
  // so the client router never lands on an API route.
  const url = new URL(String(target), "http://local.invalid");
  // whatever stopped it (the provider refused, or too many requests), the person needs to know that no code is coming
  if (!url.pathname.endsWith("/verify-request")) return "/login?error=EmailSignin";
  (await cookies()).set(LOGIN_EMAIL_COOKIE, email, { httpOnly: true, sameSite: "lax", path: "/login", maxAge: CODE_LIFE_S, secure: getEnv().APP_URL.startsWith("https:") });
  return "/login/verify";
}
