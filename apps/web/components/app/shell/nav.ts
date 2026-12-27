import { Bot, ChartColumn, ClipboardList, LayoutDashboard, LineChart, Package, Settings, Truck, type LucideIcon } from "lucide-react";
import type { MessageKey } from "@/lib/i18n/core";

export type NavTab = { href: string; /** message key */ label: MessageKey; needsAudit?: boolean; needsFinance?: boolean };
export type NavSection = { label: MessageKey; icon: LucideIcon; tabs: NavTab[] };

/** Eight places in the menu. Pages that belong together are tabs of one section; every page keeps its address. */
export const NAV_SECTIONS: NavSection[] = [
  { label: "common.overview", icon: LayoutDashboard, tabs: [{ href: "/app/dashboard", label: "common.overview" }] },
  {
    label: "nav.stock",
    icon: Package,
    tabs: [
      { href: "/app/inventory", label: "nav.onHand" },
      { href: "/app/products", label: "common.products" },
      { href: "/app/documents", label: "nav.invoices" },
      { href: "/app/sales", label: "common.sales" },
    ],
  },
  {
    label: "nav.forecast",
    icon: LineChart,
    tabs: [
      { href: "/app/forecast/recommendations", label: "nav.orderSuggestions" },
      { href: "/app/forecast", label: "common.demandForecast" },
      { href: "/app/forecast/risk", label: "common.stockRisk" },
    ],
  },
  {
    label: "nav.suppliers",
    icon: Truck,
    tabs: [
      { href: "/app/suppliers", label: "nav.suppliers" },
      { href: "/app/quotes", label: "common.quotes" },
    ],
  },
  {
    label: "nav.orders",
    icon: ClipboardList,
    tabs: [
      { href: "/app/orders", label: "common.purchaseOrders" },
      { href: "/app/incoming", label: "common.incomingGoods" },
      { href: "/app/disputes", label: "common.disputes" },
    ],
  },
  {
    label: "nav.finance",
    icon: ChartColumn,
    tabs: [
      { href: "/app/finance", label: "nav.report", needsFinance: true },
      { href: "/app/treasury", label: "nav.vault" },
      { href: "/app/transactions", label: "common.transactions" },
    ],
  },
  { label: "common.aiAssistant", icon: Bot, tabs: [{ href: "/app/agent", label: "common.aiAssistant" }] },
  {
    label: "common.settings",
    icon: Settings,
    tabs: [
      { href: "/app/settings", label: "common.settings" },
      { href: "/app/setup", label: "nav.setupGuide" },
      { href: "/app/audit", label: "common.activityLog", needsAudit: true },
    ],
  },
];

/** Mobile bottom bar: the daily jobs, plus "Menu" for everything else. */
export const BOTTOM_NAV: MessageKey[] = ["common.overview", "nav.stock", "nav.forecast", "nav.orders"];

/** The section and tab a page belongs to; the longest address wins, so /app/forecast/risk is not /app/forecast. */
export function locate(path: string, sections: NavSection[]) {
  let best: { section: NavSection; tab: NavTab } | null = null;
  for (const section of sections)
    for (const tab of section.tabs)
      if ((path === tab.href || path.startsWith(`${tab.href}/`)) && tab.href.length > (best?.tab.href.length ?? 0)) best = { section, tab };
  return best;
}
