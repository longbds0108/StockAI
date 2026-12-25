import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { cookies } from "next/headers";
import { DEV_LOGIN_COOKIE, devLinkFor } from "@/lib/server/auth/dev-mailbox";
import { devEmailTransport } from "@/lib/server/env";

export const generateMetadata = pageTitle("auth.checkYourEmailPageTitle");
export const dynamic = "force-dynamic";

export default async function VerifyPage() {
  const { t } = await getI18n();
  // Local development only: there is no email service, so show the link here.
  const dev =
    devEmailTransport() && process.env.NODE_ENV !== "production"
      ? devLinkFor((await cookies()).get(DEV_LOGIN_COOKIE)?.value)
      : null;
  return (
    <div className="app-card p-7 text-center shadow-[0_30px_60px_-30px_rgb(16_24_40/0.25)] sm:p-8">
      <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-blush text-primary">
        <MailCheck size={22} />
      </span>
      <h1 className="heading mt-4 text-[1.5rem]">{t("auth.checkYourEmail")}</h1>
      <p className="mt-2 text-[15px] text-muted">
        {t("auth.weSentYouASignIn")}
      </p>
      {dev && (
        <div className="mt-6 rounded-xl border border-dashed border-primary-soft bg-blush/60 p-4 text-left">
          <p className="text-[12px] font-[600] text-primary-deep">{t("auth.developmentModeLocal")}</p>
          <p className="mt-1 text-[13px] text-ink/80">{t("auth.noEmailServiceIsSetUp", { email: dev.email })}</p>
          <a href={dev.url} className="mt-3 btn btn-primary btn-sm w-full">
            {t("auth.openTheSignInLink")}
          </a>
        </div>
      )}
      <Link href="/login" className="mt-6 inline-block text-[14px] text-muted underline-offset-4 hover:text-ink hover:underline">
        {t("auth.useAnotherEmail")}
      </Link>
    </div>
  );
}
