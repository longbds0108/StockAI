import Link from "@/components/ui/Link";
import { ArrowRight, CheckCircle2, ClipboardList, Hourglass, PackageMinus, PackagePlus, ScanLine, ShieldAlert, Snowflake, type LucideIcon } from "lucide-react";
import { getI18n } from "@/lib/i18n/server";
import type { StoreAccess } from "@/lib/server/permissions/access";
import type { OrderTodo, storeTodos } from "@/lib/server/services/next-actions";

type Row = { key: string; icon: LucideIcon; title: string; note?: string; action: string; href: string; urgent?: boolean };

/** What to do now, most urgent first. Every row is a real record of this store and opens the place where it is done. */
export async function NextActions({ orders, store, access, quiet }: { /** another card on the page already has the main button */ quiet?: boolean; access: StoreAccess; orders: { mine: OrderTodo[]; waiting: OrderTodo[] }; store: Awaited<ReturnType<typeof storeTodos>> }) {
  const { t, fmt } = await getI18n();
  const about = (o: OrderTodo) => `${o.number} · ${o.supplierName} · ${fmt.money(o.totalMinor, o.currency)}`;
  const orderRow = (o: OrderTodo): Row => ({
    key: o.orderId, icon: o.urgent ? ShieldAlert : ClipboardList, title: t(`guide.${o.task}`), note: about(o), urgent: o.urgent,
    action: t(`guide.do.${o.task === "RECEIVE_REST" ? "RECEIVE" : o.task === "SECURE_AGAIN" ? "SECURE" : (o.task as "APPROVE")}`),
    href: o.task === "RECEIVE" || o.task === "RECEIVE_REST" ? `/app/orders/${o.orderId}/receive` : `/app/orders/${o.orderId}`,
  });
  const canOrder = access.role !== "VIEWER";
  const rows: Row[] = [
    ...(store.frozen ? [{ key: "frozen", icon: Snowflake, title: t("todo.frozen"), action: t("todo.frozen.do"), href: "/app/treasury", urgent: true }] : []),
    ...(store.unclearPayments ? [{ key: "unclear", icon: ShieldAlert, title: t("todo.unclear", { n: store.unclearPayments }), note: t("todo.unclear.why"), action: t("todo.unclear.do"), href: "/app/treasury#requests", urgent: true }] : []),
    ...orders.mine.map(orderRow),
    ...(store.reorder?.n && canOrder ? [{ key: "reorder", icon: PackagePlus, title: t("todo.reorder", { n: store.reorder.n }), note: store.reorder.names.join(", "), action: t("todo.reorder.do"), href: "/app/forecast/recommendations" }] : []),
    ...(store.invoices ? [{ key: "invoices", icon: ScanLine, title: t("todo.invoices", { n: store.invoices }), note: t("todo.invoices.why"), action: t("todo.invoices.do"), href: "/app/documents" }] : []),
    // once there is a suggestion for them, low products need no second row
    ...(!store.reorder?.n && store.out + store.low ? [{ key: "low", icon: PackageMinus, title: t("todo.low", { n: store.out + store.low }), action: t("todo.low.do"), href: "/app/inventory?filter=low" }] : []),
    ...(store.unknown && canOrder ? [{ key: "unknown", icon: PackageMinus, title: t("todo.unknown", { n: store.unknown }), note: t("todo.unknown.why"), action: t("todo.unknown.do"), href: "/app/inventory?filter=unknown" }] : []),
  ];
  const shown = rows.slice(0, 6);
  return (
    <section className="app-card mb-5" aria-label={t("todo.title")} data-testid="next-actions">
      <div className="card-head">
        <h2 className="card-title">{t("todo.title")}</h2>
        {rows.length > shown.length && <Link href="/app/orders" className="text-[12.5px] font-[560] text-primary-deep hover:underline">{t("todo.more")}</Link>}
      </div>
      {shown.length === 0 ? (
        <div className="flex gap-3 px-5 py-5 sm:px-6">
          <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-success" />
          <p className="text-[14px]"><span className="block font-[600]">{t("todo.none")}</span><span className="text-[13px] text-muted">{t("todo.none.why")}</span></p>
        </div>
      ) : (
        <ul className="divide-y divide-line-soft">
          {shown.map(({ icon: Icon, ...r }, i) => (
            <li key={r.key} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
              <span className="flex min-w-0 flex-1 gap-3">
                <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${r.urgent ? "bg-danger-bg text-danger" : "bg-primary-light text-primary"}`}><Icon size={17} strokeWidth={1.9} /></span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-[600] leading-snug">{r.title}{r.urgent && <span className="badge badge-danger ml-2 align-middle">{t("todo.urgent")}</span>}</span>
                  {r.note && <span className="block truncate text-[12.5px] text-muted">{r.note}</span>}
                </span>
              </span>
              <Link href={r.href} className={`btn btn-sm shrink-0 self-start max-sm:ml-12 sm:self-center ${i === 0 && !quiet ? "btn-primary" : "btn-ghost"}`}>{r.action}<ArrowRight size={15} /></Link>
            </li>
          ))}
        </ul>
      )}
      {orders.waiting.length > 0 && (
        <details className="border-t border-line-soft">
          <summary className="flex cursor-pointer items-center gap-2 px-5 py-3 text-[13px] font-[560] text-muted hover:text-ink sm:px-6"><Hourglass size={15} />{t("todo.waiting", { n: orders.waiting.length })}</summary>
          <ul className="divide-y divide-line-soft border-t border-line-soft">
            {orders.waiting.slice(0, 8).map((o) => (
              <li key={o.orderId}>
                <Link href={`/app/orders/${o.orderId}`} className="block px-5 py-2.5 hover:bg-canvas sm:px-6"><span className="block text-[13px] font-[560]">{t(`guide.${o.task}`)}</span><span className="block truncate text-[12.5px] text-muted">{about(o)}</span></Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
