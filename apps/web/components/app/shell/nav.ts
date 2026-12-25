import {
  ArrowLeftRight,
  ChartColumn,
  Gavel,
  PackageOpen,
  Bot,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LineChart,
  Package,
  ReceiptText,
  ScrollText,
  Settings,
  ShieldAlert,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { MessageKey } from "@/lib/i18n/core";

export type NavItem = {
  href: string;
  /** message key */
  label: MessageKey;
  icon: LucideIcon;
  needsAudit?: boolean;
  needsFinance?: boolean;
};

export const NAV_GROUPS: { label: MessageKey; items: NavItem[] }[] = [
  {
    label: "common.store",
    items: [
      { href: "/app/dashboard", label: "common.overview", icon: LayoutDashboard },
      { href: "/app/inventory", label: "common.inventory", icon: Package },
      { href: "/app/products", label: "common.products", icon: Boxes },
      { href: "/app/sales", label: "common.sales", icon: ReceiptText },
    ],
  },
  {
    label: "nav.purchasing",
    items: [
      { href: "/app/suppliers", label: "nav.suppliers", icon: Truck },
      { href: "/app/quotes", label: "common.quotes", icon: ReceiptText },
      { href: "/app/orders", label: "common.purchaseOrders", icon: ClipboardList },
      { href: "/app/incoming", label: "common.incomingGoods", icon: PackageOpen },
      { href: "/app/disputes", label: "common.disputes", icon: Gavel },
      { href: "/app/documents", label: "common.documents", icon: FileText },
    ],
  },
  {
    label: "nav.aiInsights",
    items: [
      { href: "/app/forecast", label: "common.demandForecast", icon: LineChart },
      { href: "/app/forecast/recommendations", label: "nav.orderSuggestions", icon: ClipboardCheck },
      { href: "/app/forecast/risk", label: "common.stockRisk", icon: ShieldAlert },
      { href: "/app/agent", label: "common.aiAssistant", icon: Bot },
    ],
  },
  {
    label: "nav.finance",
    items: [
      { href: "/app/finance", label: "finance.finance", icon: ChartColumn, needsFinance: true },
      { href: "/app/treasury", label: "common.budget", icon: Wallet },
      { href: "/app/transactions", label: "common.transactions", icon: ArrowLeftRight },
    ],
  },
  {
    label: "common.management",
    items: [
      { href: "/app/audit", label: "common.activityLog", icon: ScrollText, needsAudit: true },
      { href: "/app/settings", label: "common.settings", icon: Settings },
    ],
  },
];

export const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));

/** Mobile bottom bar: the daily jobs, plus "Menu" for everything else. */
export const BOTTOM_NAV = ["/app/dashboard", "/app/products", "/app/inventory", "/app/orders"];

export const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
