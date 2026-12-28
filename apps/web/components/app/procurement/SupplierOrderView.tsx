"use client";

import { I18nProvider, useI18n } from "@/lib/i18n/client";
import { useEffect, useEffectEvent, useState } from "react";
import { useHashToken } from "@/lib/client/hash-token";
import type { viewSupplierLink } from "@/lib/server/services/supplier-links";
import { SupplierAnswerForm } from "./SupplierAnswerForm";
import { SupplierEscrow } from "./SupplierEscrow";
import { SupplierNext } from "./SupplierNext";
import { SupplierSteps } from "./SupplierSteps";

export type View = Awaited<ReturnType<typeof viewSupplierLink>>;
type State = { token: string; view?: View; code?: string };

/** The order a supplier link points at. The token comes from the URL fragment and is only ever sent in a header. */
export function SupplierOrderView() {
  const { t, fmt } = useI18n();
  const token = useHashToken();
  const [state, setState] = useState<State | null>(null);
  const [round, setRound] = useState(0);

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
      // a second reading that fails leaves the order on the screen
      if (current) setState((was) => (!next.view && was?.view && was.token === token ? was : next));
    })();
    return () => {
      current = false;
    };
  }, [token, round]);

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
        <p className="mt-4 text-[14px] leading-relaxed text-muted">{t("sup.badLink")}</p>
      </main>
    );
  }

  // the order is shown in the supplier's language, with the store's formats and time zone
  return (
    <I18nProvider region={state.view.region}>
      <div lang={state.view.region.language}>
        <Order key={`${state.view.state}:${state.view.escrow?.id}`} view={state.view} token={token} onStale={() => setRound((n) => n + 1)} />
      </div>
    </I18nProvider>
  );
}

/** the supplier's step for each state of the money; none once it went back to the store */
const STEP_AT: Record<string, number> = { Authorized: 1, Funded: 2, Confirmed: 2, Shipped: 3, Disputed: 3, Settled: 4, PartiallySettled: 4 };

function Order({ view, token, onStale }: { view: View; token: string; /** read the order again */ onStale: () => void }) {
  const { t, fmt } = useI18n();
  const o = view.order;
  const [state, setState] = useState(view.escrow?.state ?? null);
  const [confirmed, setConfirmed] = useState(view.answer?.decision === "CONFIRMED");
  const at = state ? (STEP_AT[state] ?? null) : confirmed ? 1 : view.state === "OPEN" ? 0 : null;
  // the store acts next. Coming back to this tab reads the order again, at most once a minute: a link may be read 60 times an hour
  const waiting = confirmed && !view.escrow;
  const reload = useEffectEvent(onStale);
  useEffect(() => {
    if (!waiting) return;
    let last = Date.now();
    const back = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
      last = Date.now();
      reload();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [waiting]);
  // an answered link stays open; one that was only made to follow the money ends at its time
  const until = { at: fmt.dateTime(o.expiresAt) };
  const note = view.state === "OPEN" && !confirmed ? t("orders.thisLinkExpiresOrAfterYou", { value: until.at })
    : view.state === "FOLLOW" ? t("se.linkUntil", until)
    : t(view.holdsFirst && at !== null && at < 4 ? "se.linkNote" : "sup.linkSeen");
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-5 py-10">
      <header>
        <p className="text-[13px] text-muted">{t("orders.from", { storeName: o.storeName })}</p>
        <h1 className="mt-1 text-[24px] font-[680] tracking-[-0.02em]">{t("common.order", { number: o.number })}</h1>
        <p className="mt-1 text-[14px] text-muted">{t("orders.to", { supplierName: o.supplierName })}</p>
      </header>

      {view.holdsFirst && at !== null && <SupplierSteps at={at} wallet={view.wallet} />}
      {/* once the money is held the next step is above the goods; before that the supplier reads the order first */}
      {view.escrow ? <SupplierEscrow first={view.escrow} token={token} onState={setState} /> : null}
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

      {view.state === "OPEN" ? (
        <section className="app-card p-4">
          <SupplierAnswerForm token={token} order={o} next={view} onConfirmed={() => setConfirmed(true)} />
        </section>
      ) : view.state === "ANSWERED" && !view.escrow ? (
        <div role="status" className="space-y-1.5 rounded-xl bg-primary-light p-4 text-[14px] leading-relaxed">
          {view.answer.decision === "CHANGE_REQUESTED" ? <p>{t("sup.changeSent")}</p> : (
            <>
              <p>{t("orders.youThisOrderAtThankYou", { value: view.answer.decision === "CONFIRMED" ? t("orders.confirmed") : t("orders.declined2"), value2: fmt.dateTime(view.answer.at) })}</p>
              {view.answer.decision === "CONFIRMED" && <SupplierNext {...view} />}
            </>
          )}
        </div>
      ) : null}
      <p className="text-[12px] text-subtle">{note}</p>
    </main>
  );
}
