import { I18nProvider } from "@/lib/i18n/client";
import { getI18n, getRegion } from "@/lib/i18n/server";
import { LanguageSwitch } from "@/components/app/RegionFields";
import Link from "next/link";
import { Logo } from "@/components/marketing/Logo";
import { HeroBackground } from "@/components/marketing/HeroBackground";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const { t, language } = await getI18n();
  return (
    <I18nProvider region={await getRegion()}>
    <div lang={language} className="app-ui relative min-h-dvh overflow-hidden">
      <div className="pointer-events-none absolute inset-0 opacity-60">
        <HeroBackground />
      </div>
      <div className="relative flex min-h-dvh flex-col items-center px-5 py-10">
        <Link href="/" aria-label={t("auth.stockai")}>
          <Logo />
        </Link>
        <main className="mt-10 w-full max-w-[420px]">{children}</main>
        <div className="mt-6 w-full max-w-[160px]">
          <LanguageSwitch />
        </div>
      </div>
    </div>
    </I18nProvider>
  );
}
