import { I18nProvider } from "@/lib/i18n/client";
import { getI18n, getRegion } from "@/lib/i18n/server";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import Link from "next/link";
import { Logo } from "@/components/marketing/Logo";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const { t, language } = await getI18n();
  return (
    <I18nProvider region={await getRegion()}>
    <div lang={language} className="app-ui relative min-h-dvh overflow-hidden bg-gradient-to-b from-blush to-white to-60%">
      <div className="relative flex min-h-dvh flex-col items-center px-5 py-10">
        <Link href="/" aria-label={t("auth.stockai")}>
          <Logo />
        </Link>
        <main className="mt-10 w-full max-w-[420px]">{children}</main>
        <LanguageToggle language={language} label={t("region.language")} className="mt-6" />
      </div>
    </div>
    </I18nProvider>
  );
}
