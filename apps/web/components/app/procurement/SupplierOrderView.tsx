"use client";

import { I18nProvider, useI18n } from "@/lib/i18n/client";
import { useEffect, useState } from "react";
import { useHashToken } from "@/lib/client/hash-token";
import type { viewSupplierLink } from "@/lib/server/services/supplier-links";
import { SupplierAnswerForm } from "./SupplierAnswerForm";
import { SupplierEscrow } from "./SupplierEscrow";

export type View = Awaited<ReturnType<typeof viewSupplierLink>>;
type State = { token: string; view?: View; code?: string };

/** The order a supplier link points at. The token comes from the URL fragment and is only ever sent in a header. */
export function SupplierOrderView() {
  const { t, fmt } = useI18n();
  const token = useHashToken();
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    if (token === null) return;
    let current = true;
    void (async () => {
      let next: State;
      try {
        const res = await fetch("/api/v1/supplier-links", { headers: { authorization: `Bearer ${token}` }, credentials: "omit", cache: "no-store" });
        const json = await res.json().catch(() => null);
        next = res.ok && json?.data ? { token, view: json.data as View } : { token, code: (json?.error?.code as string | undefined) ?? "INTERNAL" };
      } catch {
        next = { token, code: "NETWORK" };
      }
      if (current) setState(next);
    })();
    return () => {
      current = false;
    };
  }, [token]);

  if (token === null || state?.token !== token) {
    return (
      <main className="mx-auto max-w-xl px-5 py-16">
        <p role="status" className="text-[14px] text-muted">
          {t("orders.openingTheOrder")}
        </p>
      </main>
    );
  }
  if (!state.view) {
    return (
      <main className="mx-auto max-w-xl px-5 py-16">
        <h1 className="text-[22px] font-[680]">{t("orders.theOrderCouldNotBeOpened")}</h1>
        <p role="alert" className="alert-error mt-4">
          {fmt.error(state.code ?? "INTERNAL")}
        </p>
      </main>
    );
  }

  // the order is shown in the supplier's language, with the store's formats and time zone
  return (
    <I18nProvider region={state.view.region}>
      <div lang={state.view.region.language}>
        <Order view={state.view} token={token} />
      </div>
    </I18nProvider>
  );
}

function Order({ view, token }: { view: View; token: string }) {
  const { t, fmt } = useI18n();
  const o = view.order;
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-5 py-10">
      <header>
        <p className="text-[13px] text-muted">{t("orders.from", { storeName: o.storeName })}</p>
        <h1 className="mt-1 text-[24px] font-[680] tracking-[-0.02em]">{t("common.order", { number: o.number })}</h1>
        <p className="mt-1 text-[14px] text-muted">{t("orders.to", { supplierName: o.supplierName })}</p>
      </header>

      <section className="app-card overflow-x-auto p-4">
        <table className="data-table is-stacked">
          <thead>
            <tr>
              <th>{t("common.products")}</th>
              <th className="text-right">{t("common.quantity")}</th>
              <th className="text-right">{t("common.unitPrice")}</th>
              <th className="text-right">{t("common.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {o.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.productName}</td>
                <td data-label={t("common.quantity")} className="text-right tabular-nums">
                  {l.qtyOrdered} {fmt.unit(l.baseUnit)}
                </td>
                <td data-label={t("common.unitPrice")} className="text-right tabular-nums">{fmt.money(l.unitPriceMinor, o.currency)}</td>
                <td data-label={t("common.amount")} className="text-right tabular-nums">{fmt.money(l.lineTotalMinor, o.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="mt-4 grid grid-cols-2 gap-2 text-[13.5px]">
          <dt className="text-muted">{t("common.deliveryFee")}</dt>
          <dd className="text-right tabular-nums">{fmt.money(o.shippingFeeMinor, o.currency)}</dd>
          <dt className="font-[620]">{t("orders.total2")}</dt>
          <dd className="text-right font-[620] tabular-nums">{fmt.money(o.totalMinor, o.currency)}</dd>
          <dt className="text-muted">{t("orders.requestedDeliveryDate")}</dt>
          <dd className="text-right">{fmt.day(o.expectedDeliveryDate)}</dd>
          <dt className="text-muted">{t("common.deliveryDeadline")}</dt>
          <dd className="text-right">{fmt.dateTime(o.deliveryDeadline)}</dd>
        </dl>
      </section>

      {view.state === "ANSWERED" && view.answer?.decision === "CHANGE_REQUESTED" ? (
        <p role="status" className="rounded-xl bg-primary-light p-4 text-[14px]">{t("sup.changeSent")}</p>
      ) : view.state === "ANSWERED" && view.answer ? (
        <p role="status" className="rounded-xl bg-primary-light p-4 text-[14px]">
          {t("orders.youThisOrderAtThankYou", { value: view.answer.decision === "CONFIRMED" ? t("orders.confirmed") : t("orders.declined2"), value2: fmt.dateTime(view.answer.at) })}
        </p>
      ) : view.state === "OPEN" ? (
        <section className="app-card p-4">
          <SupplierAnswerForm token={token} order={o} />
        </section>
      ) : null}
      {view.escrow ? <SupplierEscrow first={view.escrow} token={token} /> : null}
      <p className="text-[12px] text-subtle">{view.state === "OPEN" ? t("orders.thisLinkExpiresOrAfterYou", { value: fmt.dateTime(o.expiresAt) }) : t("se.linkNote", { at: fmt.dateTime(o.expiresAt) })}</p>
    </main>
  );
}
