import { getI18n } from "@/lib/i18n/server";
import Link from "next/link";

const TABS = [
  { key: "overview", href: "/app/forecast", label: "common.overview" },
  { key: "recommendations", href: "/app/forecast/recommendations", label: "common.suggestAnOrder" },
  { key: "risk", href: "/app/forecast/risk", label: "common.stockRisk" },
] as const;

/** Section switcher for the forecast pages. Plain links, so it works without JavaScript. */
export async function ForecastTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  const { t } = await getI18n();
  return (
    <nav aria-label={t("forecast.forecastSections")} className="segmented -mx-1 mb-5 overflow-x-auto">
      {TABS.map((x) => (
        <Link key={x.key} href={x.href} aria-current={x.key === active ? "page" : undefined}>
          {t(x.label)}
        </Link>
      ))}
    </nav>
  );
}
