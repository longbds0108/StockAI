import { getI18n } from "@/lib/i18n/server";
import { LINKS } from "@/lib/links";
import { Logo } from "./Logo";

export async function Footer() {
  const { t } = await getI18n();
  const links = [
    [t("landing.product"), LINKS.product],
    [t("landing.how"), LINKS.how],
    [t("docs.nav"), LINKS.docs],
    [t("landing.logIn"), LINKS.login],
  ];
  return (
    <footer className="container-page flex flex-col gap-4 py-8 md:flex-row md:items-center md:justify-between">
      <Logo size="sm" />
      <nav aria-label={t("landing.footer")}>
        <ul className="-ml-3 flex flex-wrap md:ml-0">
          {links.map(([label, href]) => (
            <li key={href}>
              <a href={href} className="inline-flex h-11 items-center px-3 text-[14px] font-medium text-muted hover:text-ink">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <p className="text-[14px] text-muted">{t("landing.rights", { year: new Date().getFullYear() })}</p>
    </footer>
  );
}
