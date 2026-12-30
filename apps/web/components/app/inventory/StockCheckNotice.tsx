import Link from "@/components/ui/Link";
import { AlertTriangle } from "lucide-react";
import { getI18n } from "@/lib/i18n/server";
import type { StockCheckDto } from "@/lib/server/services/inventory";

/** What the daily check of stock against the ledger found. It offers no "fix": either figure could be the wrong one. */
export async function StockCheckNotice({ check, quiet = false }: { check: StockCheckDto; /** nothing to show when all is well */ quiet?: boolean }) {
  const { t, fmt } = await getI18n();
  if (check.open.length === 0) {
    if (quiet) return null;
    return (
      <p className="mb-4 text-[12px] text-muted" data-testid="stock-check">
        {check.lastCheckedAt ? t("inventory.checkOk", { at: fmt.dateTime(check.lastCheckedAt) }) : t("inventory.checkNever")}
      </p>
    );
  }
  return (
    <section role="alert" className="app-card mb-5 p-4" data-testid="stock-check" aria-label={t("inventory.checkTitle")}>
      <div className="flex items-start gap-2.5">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-danger" aria-hidden />
        <div className="min-w-0">
          <h2 className="card-title">{t("inventory.checkFound", { count: check.open.length })}</h2>
          <p className="mt-1 text-[13px] text-muted">{t("inventory.checkExplain")}</p>
          <ul className="mt-3 space-y-1.5 text-[13px]">
            {check.open.slice(0, 5).map((m) => (
              <li key={m.productId}>
                <Link href={`/app/inventory/${m.productId}`} className="font-[600] underline-offset-2 hover:underline">{m.name}</Link>
                {": "}
                <span className="num">{t("inventory.checkLine", { onHand: fmt.qty(Number(m.onHand)), ledger: fmt.qty(Number(m.ledgerSum)), at: fmt.dateTime(m.detectedAt) })}</span>
              </li>
            ))}
          </ul>
          {check.open.length > 5 && <p className="mt-2 text-[13px] text-muted">{t("inventory.checkMore", { count: check.open.length - 5 })}</p>}
        </div>
      </div>
    </section>
  );
}
