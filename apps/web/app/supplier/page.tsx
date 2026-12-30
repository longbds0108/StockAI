import type { Metadata } from "next";
import { SupplierOrderView } from "@/components/app/procurement/SupplierOrderView";
import { I18nProvider } from "@/lib/i18n/client";
import { DEFAULT_REGION } from "@/lib/i18n/core";
import { translate } from "@/lib/i18n/texts";
import { visitorLanguage } from "@/lib/server/visitor";

/**
 * Public confirmation page for a supplier. No account, no app navigation, not indexed, and it sends no referrer.
 * The link is /supplier#<token>. Browsers never send the part after "#", so the token is not in any server or proxy
 * log, and a link preview or crawler that fetches this page gets only an empty shell. The page reads the token in the
 * browser and sends it in a header.
 */
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: translate(await visitorLanguage(), "supplierLink.confirmOrderPageTitle"),
    robots: { index: false, follow: false, nocache: true },
    referrer: "no-referrer",
  };
}

export default async function SupplierConfirmPage() {
  const language = await visitorLanguage();
  return (
    <I18nProvider region={{ ...DEFAULT_REGION, language, locale: language }}>
      <div className="app-ui"><SupplierOrderView /></div>
    </I18nProvider>
  );
}
