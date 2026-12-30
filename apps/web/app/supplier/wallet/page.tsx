import type { Metadata } from "next";
import { WalletProof } from "@/components/app/procurement/WalletProof";
import { I18nProvider } from "@/lib/i18n/client";
import { DEFAULT_REGION } from "@/lib/i18n/core";
import { translate } from "@/lib/i18n/texts";
import { visitorLanguage } from "@/lib/server/visitor";

/** Public page: the supplier proves the wallet that gets paid. The token stays after "#", as on /supplier. */
export async function generateMetadata(): Promise<Metadata> {
  return { title: translate(await visitorLanguage(), "sw.pageTitle"), robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };
}

export default async function SupplierWalletPage() {
  const language = await visitorLanguage();
  return (
    <I18nProvider region={{ ...DEFAULT_REGION, language, locale: language }}>
      <div className="app-ui"><WalletProof /></div>
    </I18nProvider>
  );
}
