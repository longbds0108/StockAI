import Link from "next/link";

const TABS = [
  { key: "overview", href: "/app/forecast", label: "Tổng quan" },
  { key: "recommendations", href: "/app/forecast/recommendations", label: "Đề xuất nhập" },
  { key: "risk", href: "/app/forecast/risk", label: "Rủi ro tồn kho" },
] as const;

/** Section switcher for the forecast pages. Plain links, so it works without JavaScript. */
export function ForecastTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Mục dự báo" className="segmented -mx-1 mb-5 overflow-x-auto">
      {TABS.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
