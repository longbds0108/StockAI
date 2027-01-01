import { I18nProvider } from "@/lib/i18n/client";
import { getI18n, getRegion, pageTitle } from "@/lib/i18n/server";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { redirect } from "next/navigation";
import { Logo } from "@/components/marketing/Logo";
import { CreateStoreForm } from "@/components/app/CreateStoreForm";
import { InvitationsNotice } from "@/components/app/InvitationsNotice";
import { getActor } from "@/lib/server/auth/actor";
import { getEnv } from "@/lib/server/env";
import { listMyInvitations } from "@/lib/server/services/invitations";
import { listMyStores } from "@/lib/server/services/stores";

export const generateMetadata = pageTitle("onboarding.createAStorePageTitle");

export default async function OnboardingPage() {
  const { t, language } = await getI18n();
  const actor = await getActor();
  if (!actor) redirect("/login");
  const stores = await listMyStores(actor);

  return (
    <I18nProvider region={await getRegion()}>
    <div lang={language} className="app-ui min-h-dvh bg-canvas px-5 py-10">
      <div className="mx-auto max-w-[520px]">
        <div className="flex items-center justify-between gap-4">
          <Logo />
          <LanguageToggle language={language} label={t("region.language")} />
        </div>
        <InvitationsNotice invitations={await listMyInvitations(actor)} className="mt-8" goTo="/app/dashboard" />
        <div className="app-card mt-8 p-7 sm:p-8">
          <p className="text-[13px] font-[600] text-primary">{t("onboarding.step12")}</p>
          <h1 className="heading mt-1 text-[1.75rem]">{t("onboarding.createYourStore")}</h1>
          <p className="mt-2 text-[15px] text-muted">
            {t("onboarding.youWillBeTheStoreOwner")}
          </p>
          <CreateStoreForm arcEnabled={getEnv().ENABLE_ARC_TESTNET} />
        </div>
        {stores.length > 0 && (
          <a href="/app/dashboard" className="mt-5 block text-center text-[14px] text-muted hover:text-ink">
            {t("onboarding.backToMyStore")}
          </a>
        )}
      </div>
    </div>
    </I18nProvider>
  );
}
