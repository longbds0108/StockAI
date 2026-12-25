import { getI18n, pageTitle } from "@/lib/i18n/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getActor } from "@/lib/server/auth/actor";
import { signIn } from "@/lib/server/auth/auth";
import { DEV_LOGIN_COOKIE } from "@/lib/server/auth/dev-mailbox";
import { PasskeySignInButton } from "@/components/auth/PasskeySignInButton";
import { devEmailTransport, emailEnabled, googleEnabled } from "@/lib/server/env";

export const generateMetadata = pageTitle("auth.signInPageTitle");

const ERRORS: Record<string, string> = {
  Verification: "auth.thisSignInLinkHasExpired",
  EmailSignin: "auth.theSignInLinkCouldNot",
  AccessDenied: "auth.thisAccountIsNotAllowedTo",
};

async function emailSignIn(formData: FormData) {
  "use server";
  if (!emailEnabled()) redirect("/login?error=EmailSignin");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (devEmailTransport()) {
    (await cookies()).set(DEV_LOGIN_COOKIE, email, { httpOnly: true, sameSite: "lax", path: "/login", maxAge: 600 });
  }
  const target = await signIn("email", { email, redirectTo: "/app", redirect: false });
  // Auth.js points at its own /api/auth/verify-request handler; go straight to our page instead,
  // so the client router never lands on an API route.
  const url = new URL(String(target), "http://local.invalid");
  if (url.pathname.endsWith("/verify-request")) redirect("/login/verify");
  redirect(url.pathname.startsWith("/login") ? `${url.pathname}${url.search}` : "/login?error=EmailSignin");
}

async function googleSignIn() {
  "use server";
  await signIn("google", { redirectTo: "/app" });
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { t } = await getI18n();
  if (await getActor()) redirect("/app");
  const { error } = await searchParams;
  const emailOn = emailEnabled();
  const message = error ? t(ERRORS[error] ?? "auth.signInFailedPleaseTryAgain") : null;

  return (
    <div className="app-card p-7 shadow-[0_30px_60px_-30px_rgb(16_24_40/0.25)] sm:p-8">
      <h1 className="heading text-[1.75rem]">{t("auth.signIn")}</h1>
      <p className="mt-2 text-[15px] text-muted">{t("auth.noPasswordNeededChooseOneOf")}</p>

      {message && (
        <p role="alert" className="alert-error mt-5">
          {message}
        </p>
      )}

      <form action={emailSignIn} className="mt-6 space-y-4">
        <div>
          <label htmlFor="email" className="label">
            {t("common.email")}
          </label>
          <input id="email" name="email" type="email" required disabled={!emailOn} aria-describedby={emailOn ? undefined : "email-off"} autoComplete="email" className="input" placeholder={t("auth.youYourstoreCom")} />
        </div>
        <button type="submit" disabled={!emailOn} className="btn btn-primary w-full">
          {t("auth.sendSignInLink")}
        </button>
        {!emailOn && (
          <p id="email-off" className="hint text-center">
            {t("auth.emailSignInIsNotConfigured")}
          </p>
        )}
      </form>

      <div className="my-5 flex items-center gap-3 text-[12.5px] text-subtle">
        <span className="h-px flex-1 bg-line" />
        {t("auth.or")}
        <span className="h-px flex-1 bg-line" />
      </div>

      <div className="space-y-2.5">
        {googleEnabled() ? (
          <form action={googleSignIn}>
            <button type="submit" className="btn btn-ghost w-full">
              <GoogleMark />{" "}{t("auth.continueWithGoogle")}
            </button>
          </form>
        ) : (
          <div>
            <button type="button" disabled className="btn btn-ghost w-full" aria-describedby="google-off">
              <GoogleMark />{" "}{t("auth.continueWithGoogle")}
            </button>
            <p id="google-off" className="hint text-center">{t("auth.googleSignInIsNotConfigured")}</p>
          </div>
        )}
        <PasskeySignInButton />
      </div>
      <p className="mt-5 text-center text-[12px] leading-relaxed text-subtle">{t("auth.passkeysWorkAfterYouAddOne")}</p>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.27c0-.79-.07-1.54-.19-2.27H12v4.3h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.56-5.17 3.56-8.65Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.57.38-2.29v-3.1H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44A11.96 11.96 0 0 0 12 0 12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.88 8.88 4.77 12 4.77Z" />
    </svg>
  );
}
