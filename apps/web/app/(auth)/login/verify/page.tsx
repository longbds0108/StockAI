import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { devCodeFor } from "@/lib/server/auth/dev-mailbox";
import { LOGIN_EMAIL_COOKIE, signInWithCode } from "@/lib/server/auth/email-code";
import { requestCode } from "@/lib/server/auth/request-code";
import { devEmailTransport } from "@/lib/server/env";

export const generateMetadata = pageTitle("auth.checkYourEmailPageTitle");
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = { wrong: "auth.codeWrong", too_many: "auth.codeTooMany" };

async function checkCode(formData: FormData) {
  "use server";
  const jar = await cookies();
  const email = jar.get(LOGIN_EMAIL_COOKIE)?.value;
  if (!email) redirect("/login");
  // people paste codes with spaces
  const result = await signInWithCode(email, String(formData.get("code") ?? "").replace(/\s/g, ""));
  if (result !== "ok") redirect(`/login/verify?error=${result}`);
  jar.delete({ name: LOGIN_EMAIL_COOKIE, path: "/login" });
  redirect("/app");
}

async function sendAgain() {
  "use server";
  const email = (await cookies()).get(LOGIN_EMAIL_COOKIE)?.value;
  const to = email ? await requestCode(email) : "/login";
  redirect(to === "/login/verify" ? "/login/verify?sent=1" : to);
}

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ error?: string; sent?: string }> }) {
  const { t } = await getI18n();
  const email = (await cookies()).get(LOGIN_EMAIL_COOKIE)?.value;
  if (!email) redirect("/login");
  const { error, sent } = await searchParams;
  // Local development only: there is no email service, so show the code here.
  const dev = devEmailTransport() && process.env.NODE_ENV !== "production" ? devCodeFor(email) : null;
  return (
    <div className="app-card p-7 text-center shadow-[0_30px_60px_-30px_rgb(16_24_40/0.25)] sm:p-8">
      <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-blush text-primary">
        <MailCheck size={22} />
      </span>
      <h1 className="heading mt-4 text-[1.5rem]">{t(dev ? "auth.code" : "auth.checkYourEmail")}</h1>
      {!dev && <p className="mt-2 break-words text-[15px] text-muted">{t("auth.weSentYouACode", { email })}</p>}
      {error ? (
        <p role="alert" className="alert-error mt-5 text-left">{t(ERRORS[error] ?? "auth.signInFailedPleaseTryAgain")}</p>
      ) : (
        sent && <p role="status" className="mt-5 text-[13.5px] text-muted">{t("auth.codeSentAgain")}</p>
      )}
      {dev && (
        <div className="mt-6 rounded-xl border border-dashed border-primary-soft bg-blush/60 p-4 text-left">
          <p className="text-[12px] font-[600] text-primary-deep">{t("auth.developmentModeLocal")}</p>
          <p className="mt-1 text-[13px] text-ink/80">{t("auth.noEmailServiceIsSetUp", { email: dev.email })}</p>
          <p data-testid="dev-code" className="mt-2 font-mono text-[1.4rem] tracking-[0.3em]">{dev.code}</p>
        </div>
      )}
      <form action={checkCode} className="mt-6 space-y-4 text-left">
        <div>
          <label htmlFor="code" className="label">{t("auth.code")}</label>
          <input
            id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus
            aria-invalid={error === "wrong" || undefined} className="input text-center font-mono text-[1.25rem] tracking-[0.3em]"
          />
        </div>
        <button type="submit" className="btn btn-primary w-full">{t("auth.signIn")}</button>
      </form>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[14px] text-muted">
        <form action={sendAgain}>
          <button type="submit" className="underline-offset-4 hover:text-ink hover:underline">{t("auth.sendAgain")}</button>
        </form>
        <Link href="/login" className="underline-offset-4 hover:text-ink hover:underline">{t("auth.useAnotherEmail")}</Link>
      </div>
    </div>
  );
}
