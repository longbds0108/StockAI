import { getI18n, pageTitle } from "@/lib/i18n/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { OtpCard, type ResendResult, type VerifyResult } from "@/components/auth/OtpCard";
import { CODE_LIFE_S } from "@/lib/server/auth/auth";
import { devCodeFor } from "@/lib/server/auth/dev-mailbox";
import { LOGIN_EMAIL_COOKIE, signInWithCode } from "@/lib/server/auth/email-code";
import { requestCode } from "@/lib/server/auth/request-code";
import { getDb } from "@/lib/server/db";
import { devEmailTransport } from "@/lib/server/env";

export const generateMetadata = pageTitle("otp.pageTitle");
export const dynamic = "force-dynamic";

/** How long the page waits before it offers another code. The server's own limit (5 codes in 10 minutes) stays apart. */
const RESEND_AFTER_S = 60;

const emailOfThisBrowser = async () => (await cookies()).get(LOGIN_EMAIL_COOKIE)?.value;

/** Answers instead of redirecting, so that the page can show what happened. The check itself is signInWithCode. */
async function verify(code: string): Promise<VerifyResult> {
  "use server";
  const email = await emailOfThisBrowser();
  if (!email) return "expired"; // the cookie lives exactly as long as the code
  return signInWithCode(email, String(code));
}

async function resend(): Promise<ResendResult> {
  "use server";
  const email = await emailOfThisBrowser();
  if (!email) redirect("/login");
  return (await requestCode(email)) === "/login/verify" ? { sent: true, resendInS: RESEND_AFTER_S, expiresInS: CODE_LIFE_S } : { sent: false };
}

async function proceed() {
  "use server";
  (await cookies()).delete({ name: LOGIN_EMAIL_COOKIE, path: "/login" });
  redirect("/app");
}

/** Seconds left, from the server's clock: a reload neither restarts the countdown nor skips it. */
async function clocksOf(email: string) {
  const newest = await getDb().verificationToken.findFirst({ where: { identifier: email }, orderBy: { expires: "desc" }, select: { expires: true } });
  if (!newest) return { resendInS: 0, expiresInS: null };
  const expiresInS = Math.floor((newest.expires.getTime() - new Date().getTime()) / 1000);
  return { expiresInS, resendInS: Math.min(RESEND_AFTER_S, Math.max(0, RESEND_AFTER_S - (CODE_LIFE_S - expiresInS))) };
}

export default async function VerifyPage() {
  const { t } = await getI18n();
  const email = await emailOfThisBrowser();
  if (!email) redirect("/login");
  // Local development only: there is no email service, so show the code here.
  const local = devEmailTransport() && process.env.NODE_ENV !== "production";
  const dev = local ? devCodeFor(email) : null;
  return (
    <OtpCard email={email} emailed={!local} {...await clocksOf(email)} verify={verify} resend={resend} proceed={proceed}>
      {dev && (
        <div className="mt-5 rounded-xl border border-dashed border-primary-soft bg-blush/60 p-3 text-left">
          <p className="text-[12px] text-ink/80">{t("otp.noEmailService")}</p>
          <p data-testid="dev-code" className="mt-1 font-mono text-[1.15rem] tracking-[0.3em]">{dev.code}</p>
        </div>
      )}
    </OtpCard>
  );
}
