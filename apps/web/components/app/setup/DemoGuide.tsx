import Link from "@/components/ui/Link";
import { Check, Download, ExternalLink } from "lucide-react";
import { getI18n } from "@/lib/i18n/server";
import type { StoreAccess } from "@/lib/server/permissions/access";
import { demoProgress } from "@/lib/server/services/demo-store";
import { FAUCET } from "@/lib/links";

type Step = { key: "suggest" | "invoice" | "order" | "supplier" | "vault" | "pay"; done: boolean; href: string; real: boolean };

/** The tour of the sample store: what to try next, and which steps are only simulated. It never starts anything itself. */
export async function DemoGuide({ access }: { access: StoreAccess }) {
  const { t } = await getI18n();
  const p = await demoProgress(access);
  const order = p.orderId ? `/app/orders/${p.orderId}` : "/app/orders";
  const steps: Step[] = [
    { key: "suggest", done: Boolean(p.orderId), href: "/app/forecast/recommendations", real: false },
    { key: "invoice", done: p.invoice, href: "/app/documents", real: false },
    { key: "order", done: Boolean(p.orderId), href: "/app/orders/new", real: false },
    { key: "supplier", done: p.supplier, href: order, real: false },
    { key: "vault", done: p.vault, href: "/app/setup?step=VAULT", real: true },
    { key: "pay", done: p.paid, href: order, real: true },
  ];
  const now = steps.find((s) => !s.done && (!s.real || p.arc));
  return (
    <section aria-labelledby="demo-title" data-testid="demo-guide" className="app-card mb-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="demo-title" className="text-[16px] font-[640]">{t("demo.title")}</h2>
        <span className="badge badge-warning">DEMO</span>
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-muted">{t("demo.intro")}</p>
      <ol className="mt-4 divide-y divide-line-soft">
        {steps.map((s, i) => (
          <li key={s.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-[620] ${s.done ? "bg-success-bg text-success-ink" : s === now ? "bg-primary-deep text-white" : "bg-canvas text-subtle"}`}>{s.done ? <Check size={14} strokeWidth={3} aria-label={t("demo.done")} /> : i + 1}</span>
            <div className="min-w-0 flex-1 basis-[220px]">
              <p className="flex flex-wrap items-center gap-2 text-[14px] font-[580]">{t(`demo.${s.key}`)}<span className={`badge ${s.real ? "badge-accent" : "badge-neutral"}`}>{t(s.real ? "demo.real" : "demo.simulated")}</span></p>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{t(`demo.${s.key}Why`)}</p>
            </div>
            <div className="flex flex-wrap gap-2 max-sm:pl-9">
              {s.key === "invoice" && <a className="btn btn-quiet btn-sm" href={`/api/v1/stores/${access.storeId}/demo-invoice`} download><Download size={14} />{t("demo.getInvoice")}</a>}
              {s.key === "vault" && p.arc && !s.done && <a className="btn btn-quiet btn-sm" href={FAUCET} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t("demo.faucet")}</a>}
              {s.real && !p.arc ? <span className="text-[12.5px] text-subtle">{t("demo.closed")}</span> : <Link className={`btn btn-sm btn-${s === now ? "primary" : "ghost"}`} href={s.href}>{t(s.done ? "demo.again" : "demo.go")}</Link>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
