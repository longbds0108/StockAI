import { getI18n } from "@/lib/i18n/server";
import { Navbar } from "./Navbar";

/** The menu of the public pages, with its labels from the server. */
export async function SiteNavbar() {
  const { t, language } = await getI18n();
  return (
    <Navbar
      language={language}
      labels={{
        home: t("landing.home"),
        nav: t("landing.nav"),
        openMenu: t("landing.openMenu"),
        closeMenu: t("landing.closeMenu"),
        product: t("landing.product"),
        how: t("landing.how"),
        docs: t("docs.nav"),
        logIn: t("landing.logIn"),
        getStarted: t("landing.getStarted"),
        language: t("region.language"),
      }}
    />
  );
}
