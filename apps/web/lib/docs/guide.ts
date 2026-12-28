import { Bot, CalendarCheck, CircleHelp, ClipboardList, Rocket, Truck, Wallet, type LucideIcon } from "lucide-react";
import type { MessageKey } from "@/lib/i18n/core";

/** A text of the guide. `names` puts the real name of a button or page into it, so the guide cannot go out of date when one is renamed. */
export type GuideText = { text: MessageKey; names?: Record<string, MessageKey> };
export type GuideSection = {
  id: string;
  icon: LucideIcon;
  title: MessageKey;
  /** in this order */
  steps?: GuideText[];
  notes?: GuideText[];
  questions?: { q: MessageKey; a: GuideText }[];
};

export const GUIDE: GuideSection[] = [
  {
    id: "start",
    icon: Rocket,
    title: "docs.start",
    steps: [{ text: "docs.start.1" }, { text: "docs.start.2" }, { text: "docs.start.3", names: { page: "common.overview" } }, { text: "docs.start.4", names: { count: "first.count.do", sales: "first.sales.do", price: "first.price.do", order: "first.order.do" } }],
    notes: [{ text: "docs.start.sample", names: { sample: "demo.open" } }],
  },
  {
    id: "daily",
    icon: CalendarCheck,
    title: "docs.daily",
    steps: [{ text: "docs.daily.1", names: { sales: "sales.recordSales" } }, { text: "docs.daily.2", names: { page: "nav.orderSuggestions" } }, { text: "docs.daily.3", names: { page: "nav.invoices", add: "documents.addToStock" } }],
  },
  {
    id: "orders",
    icon: ClipboardList,
    title: "docs.orders",
    steps: [
      { text: "docs.orders.1", names: { approve: "buy.approve" } },
      { text: "docs.orders.2", names: { link: "orders.createConfirmationLink" } },
      { text: "docs.orders.wallet", names: { ask: "swallet.request", allow: "treasury.allow" } },
      { text: "docs.orders.3", names: { hold: "escrow.authorize" } },
      { text: "docs.orders.4", names: { receive: "common.receiveGoods" } },
      { text: "docs.orders.5", names: { pay: "escrow.accept", report: "report.open" } },
    ],
    notes: [{ text: "docs.orders.phone", names: { record: "orders.recordAnAnswerByPhoneOr" } }],
  },
  {
    id: "money",
    icon: Wallet,
    title: "docs.money",
    steps: [{ text: "docs.money.1", names: { page: "nav.vault", wallet: "wallet.createButton" } }, { text: "docs.money.2", names: { page: "common.overview", receive: "receive.button" } }, { text: "docs.money.3", names: { create: "treasury.createVault", deposit: "treasury.deposit", limits: "treasury.setLimits" } }],
    notes: [{ text: "docs.money.test" }, { text: "docs.money.limits" }],
  },
  {
    id: "assistant",
    icon: Bot,
    title: "common.aiAssistant",
    notes: [{ text: "docs.assistant.ask" }, { text: "docs.assistant.check" }],
  },
  {
    id: "suppliers",
    icon: Truck,
    title: "docs.suppliers",
    steps: [
      { text: "docs.suppliers.1", names: { confirm: "common.confirmOrder" } },
      { text: "docs.suppliers.2" },
      { text: "docs.suppliers.3", names: { secured: "chain.escrow.Funded", accept: "se.confirm" } },
      { text: "docs.suppliers.4", names: { sent: "se.ship" } },
      { text: "docs.suppliers.5" },
    ],
  },
  {
    id: "help",
    icon: CircleHelp,
    title: "docs.help",
    questions: [
      { q: "docs.help.code", a: { text: "docs.help.codeAnswer" } },
      { q: "docs.help.wait", a: { text: "docs.help.waitAnswer" } },
      { q: "docs.help.refused", a: { text: "docs.help.refusedAnswer" } },
      { q: "docs.help.late", a: { text: "docs.help.lateAnswer" } },
      { q: "docs.help.goods", a: { text: "docs.help.goodsAnswer", names: { report: "report.open" } } },
      { q: "docs.help.leak", a: { text: "docs.help.leakAnswer", names: { page: "nav.vault", freeze: "treasury.freeze" } } },
    ],
  },
];
