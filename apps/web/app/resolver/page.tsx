import type { Metadata } from "next";
import { ResolverCase } from "@/components/app/procurement/ResolverCase";
import { I18nProvider } from "@/lib/i18n/client";
import { DEFAULT_REGION } from "@/lib/i18n/core";
import { translate } from "@/lib/i18n/texts";
import { visitorLanguage } from "@/lib/server/visitor";

/** Public page for the independent resolver of one dispute. The token stays after "#", as on /supplier. */
export async function generateMetadata(): Promise<Metadata> {
  return { title: translate(await visitorLanguage(), "rs.pageTitle"), robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };
}

export default async function ResolverPage() {
  const language = await visitorLanguage();
  return (
    <I18nProvider region={{ ...DEFAULT_REGION, language, locale: language }}>
      <div className="app-ui"><ResolverCase /></div>
    </I18nProvider>
  );
}
