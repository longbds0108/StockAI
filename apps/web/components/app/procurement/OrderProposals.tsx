"use client";

import Link from "@/components/ui/Link";
import { ArrowRight } from "lucide-react";
import type { OrderProposal } from "@/lib/server/services/order-proposals";
import { useI18n } from "@/lib/i18n/client";

/** Draft orders worked out from the forecast and the confirmed quotes. The link opens the form; nothing is created here. */
export function OrderProposals({ items }: { items: OrderProposal[] }) {
  const { t, fmt } = useI18n();
  return (
    <ul className="grid gap-3 sm:grid-cols-2" data-testid="order-proposals">
      {items.map((p, i) => (
        <li key={p.quoteId} className="flex flex-col gap-3 rounded-xl border border-line-soft p-4 text-[13.5px]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <b className="font-[620]">{p.supplierName}</b>
            <span className="num font-[620]">{fmt.money(p.totalMinor, p.currency)}</span>
          </div>
          <ul className="space-y-1 text-[13px]">
            {p.lines.slice(0, 6).map((l) => (
              <li key={l.productId} className="flex justify-between gap-3">
                <span className="min-w-0 break-words">{l.name}</span>
                <span className="num shrink-0 text-muted">{fmt.num(l.qty, 0)} {fmt.unit(l.baseUnit)}{l.raisedToMinimum ? ` · ${t("proposal.minimum")}` : ""}</span>
              </li>
            ))}
            {p.lines.length > 6 && <li className="text-subtle">{t("proposal.more", { n: p.lines.length - 6 })}</li>}
          </ul>
          {p.overBudget && <p><span className="badge badge-warning">{t("budget.overBadge")}</span></p>}
          <Link className={`btn btn-sm mt-auto w-fit ${i === 0 ? "btn-primary" : "btn-ghost"}`} href={`/app/orders/new?quote=${p.quoteId}`}>{t("proposal.open")}{" "}<ArrowRight size={14} aria-hidden /></Link>
        </li>
      ))}
    </ul>
  );
}
