import Link from "@/components/ui/Link";
import { getI18n } from "@/lib/i18n/server";
import type { StoreAccess } from "@/lib/server/permissions/access";
import { getBudget } from "@/lib/server/services/budget";
import { BudgetForm } from "./BudgetForm";

/** What can still be spent on stock: available, minus approved orders that are not paid yet, minus the reserve. */
export async function BudgetCard({ access }: { access: StoreAccess }) {
  const { t, fmt } = await getI18n();
  const b = await getBudget(access);
  const money = (v: string | null) => (v === null ? "—" : fmt.money(v, b.currency));
  const over = b.spendableMinor !== null && b.spendableMinor.startsWith("-");
  const rows = [
    { label: t("budget.available"), value: money(b.availableMinor), note: b.source === "VAULT" ? t("budget.fromVault") : b.source === "OWNER" ? t("budget.fromOwner", { at: fmt.dateTime(b.asOf) }) : null },
    { label: t("budget.commitments"), value: b.commitmentsMinor === "0" ? money("0") : `− ${money(b.commitmentsMinor)}`, note: null },
    { label: t("budget.reserve"), value: b.reserveMinor === "0" ? money("0") : `− ${money(b.reserveMinor)}`, note: null },
  ];
  return (
    <section className="app-card h-full" aria-label={t("budget.title")}>
      <div className="card-head flex-wrap">
        <h2 className="card-title">{t("budget.title")}</h2>
        {b.canEdit && <BudgetForm key={b.version} storeId={access.storeId} budget={b} />}
      </div>
      <div className="space-y-3 px-5 py-5 text-[13.5px] sm:px-6">
        <dl className="space-y-3">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted">{r.label}{r.note && <span className="block text-[12px] text-subtle">{r.note}</span>}</dt>
            <dd className="num shrink-0">{r.value}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 border-t border-line-soft pt-3">
          <dt className="font-[620]">{t("budget.spendable")}</dt>
          <dd className={`num shrink-0 text-[20px] font-[660] ${over ? "text-danger" : ""}`} data-testid="budget-spendable">{over ? money("0") : money(b.spendableMinor)}</dd>
        </div>
        </dl>
        {over && <p className="text-[12.5px] text-danger">{t("budget.over", { amount: money(b.spendableMinor!.slice(1)) })}</p>}
        {b.source === null && <p className="text-[12.5px] text-muted">{t("budget.none")}</p>}
        {b.note && <p className="text-[12.5px] text-muted">{b.note}</p>}
        {b.openOrders.length > 0 && (
          <ul className="space-y-1 border-t border-line-soft pt-3 text-[12.5px]">
            {b.openOrders.slice(0, 8).map((o) => (
              <li key={o.orderId} className="flex justify-between gap-4"><Link className="text-primary hover:underline" href={`/app/orders/${o.orderId}`}>{o.number}</Link><span className="num">{money(o.minor)}</span></li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
