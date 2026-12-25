import type { Metadata } from "next";
import { headers } from "next/headers";
import { UI_LANGUAGES } from "@stockai/shared";
import { SupplierOrderView } from "@/components/app/procurement/SupplierOrderView";
import { I18nProvider } from "@/lib/i18n/client";
import { DEFAULT_REGION, translate } from "@/lib/i18n/core";
import { chosenLanguage } from "@/lib/server/text";

/** Before the order is loaded we only know the browser: its chosen language, then Accept-Language, then English. */
async function visitorLanguage() {
  const wanted = ((await headers()).get("accept-language") ?? "").split(",").map((x) => x.trim().slice(0, 2).toLowerCase());
  return (await chosenLanguage()) ?? UI_LANGUAGES.find((l) => l === wanted.find((w) => (UI_LANGUAGES as readonly string[]).includes(w))) ?? DEFAULT_REGION.language;
}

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
      <SupplierOrderView />
    </I18nProvider>
  );
}
