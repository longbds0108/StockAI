"use client";

import { useState } from "react";
import Link from "@/components/ui/Link";
import { useRouter } from "@/lib/client/router";
import { CircleAlert, CircleCheck, Trash2, Truck } from "lucide-react";
import { useTruck } from "@/components/app/truck/TruckTrip";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useI18n } from "@/lib/i18n/client";
import type { BuyPlan } from "@/lib/server/services/buy-plan";
import { bestOffer, priceBasket, startBasket, type Basket } from "./basket";
import { ErrorBox, Labeled } from "./shared";

type Created = { id: string; number: string; version: number; revision: number; totalMinor: string; contentHash: string };

/**
 * One page from a suggestion to an approved order: what to buy and why, from whom, for how much, and whether the money
 * is there. "Create and approve" does the three server steps in a row and approves only the total and the content shown
 * here; if anything differs, the order stays a draft and its page opens. No money moves on this page.
 */
export function NewOrderForm({ storeId, plan, defaultDate, startWith, product, canApprove, canSubmit }: { storeId: string; plan: BuyPlan; defaultDate: string; startWith?: string; product?: string; canApprove: boolean; canSubmit: boolean }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const truck = useTruck();
  const idem = useIdempotencyKey();
  const needs = product && plan.needs.some((n) => n.productId === product) ? plan.needs.filter((n) => n.productId === product) : plan.needs;
  const sellers = product ? plan.offers.filter((o) => o.lines.some((l) => l.productId === product)) : [];
  const first = plan.offers.find((o) => o.id === startWith) ?? bestOffer(sellers.length ? sellers : plan.offers, needs)!;
  const [offerId, setOfferId] = useState(first.id);
  const [basket, setBasket] = useState<Basket>(() => {
    const start = startBasket(first, needs);
    const wanted = first.lines.find((l) => l.productId === product);
    return wanted && !start.some((b) => b.productId === product) ? [{ productId: wanted.productId, qty: String(wanted.moq) }] : start;
  });
  const [date, setDate] = useState(defaultDate);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<"approve" | "submit" | "draft" | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const offer = plan.offers.find((o) => o.id === offerId)!;
  const now = priceBasket(offer, basket);
  const money = (v: bigint | string | null) => (v === null ? "—" : fmt.money(v.toString(), offer.currency));
  const need = new Map(plan.needs.map((n) => [n.productId, n]));
  const nameOf = (id: string) => plan.offers.flatMap((o) => o.lines).find((l) => l.productId === id)?.name ?? "—";
  const others = offer.lines.filter((l) => !basket.some((b) => b.productId === l.productId));
  const clash = now.lines.filter((l) => plan.busy[l.productId] && Number(l.qty) > 0);

  // the same goods at every supplier who sells at least one of them
  const choices = plan.offers.map((o) => ({ o, p: priceBasket(o, basket) })).filter((x) => x.o.id === offerId || x.p.lines.length > 0)
    // the ones that sell everything come first, then the lowest total
    .sort((a, b) => a.p.lacks.length - b.p.lacks.length || (a.p.total === null || b.p.total === null ? 0 : a.p.total < b.p.total ? -1 : a.p.total > b.p.total ? 1 : 0));
  const full = choices.filter((x) => x.p.lacks.length === 0 && x.p.total !== null && x.o.currency === offer.currency);
  const cheapest = full.length > 1 ? full.reduce((a, b) => (b.p.total! < a.p.total! ? b : a)).o.id : null;

  const total = now.total;
  const usdc = offer.currency === "USDC";
  const m = plan.money;
  const left = m.spendableMinor === null || total === null || !usdc ? null : BigInt(m.spendableMinor) - total;
  const over = left !== null && left < 0n;
  const limit = m.maxOrderMinor ?? m.ceilingMinor;
  const checks = usdc && total !== null && now.any ? [
    ...(m.spendableMinor !== null ? [{ key: "budget", ok: !over, text: over ? t("buy.overBudget", { amount: money(-left!) }) : t("buy.budgetLeft", { amount: money(left) }) }] : []),
    ...(m.seesVault ? [
      ...(limit !== null ? [{ key: "limit", ok: total <= BigInt(limit), text: t(total <= BigInt(limit) ? "buy.limitOk" : "buy.limitOver", { limit: money(limit) }) }] : []),
      { key: "vault", ok: m.vaultMinor !== null && total <= BigInt(m.vaultMinor), text: m.vaultMinor === null ? t("buy.noVault") : t(total <= BigInt(m.vaultMinor) ? "buy.vaultOk" : "buy.vaultLow", { amount: money(m.vaultMinor) }) },
    ] : []),
  ] : [];

  function choose(id: string) {
    const next = plan.offers.find((o) => o.id === id)!;
    setOfferId(id);
    // every supplier has their own minimum; quantities already above it stay as typed
    setBasket((cur) => {
      const raised = cur.map((b) => { const l = next.lines.find((x) => x.productId === b.productId); return l && /^\d+$/.test(b.qty) && Number(b.qty) > 0 && Number(b.qty) < l.moq ? { ...b, qty: String(l.moq) } : b; });
      return raised.some((b) => next.lines.some((l) => l.productId === b.productId)) ? raised : startBasket(next, plan.needs);
    });
  }
  const setQty = (id: string, qty: string) => setBasket((cur) => cur.map((b) => (b.productId === id ? { ...b, qty } : b)));

  async function send(kind: "approve" | "submit" | "draft") {
    if (total === null) return setError({ code: "VALIDATION_FAILED", message: "" });
    const body = {
      supplierId: offer.supplierId, quoteId: offer.id,
      lines: now.lines.filter((l) => Number(l.qty) > 0).map((l) => ({ productId: l.productId, qtyOrdered: l.qty.trim() })),
      expectedDeliveryDate: date || null, note: note.trim() || null, expectedTotalMinor: total.toString(),
    };
    setPending(kind);
    setError(null);
    truck.go({ title: t("truck.orderMaking"), text: offer.supplierName });
    const base = `/api/v1/stores/${storeId}/orders`;
    const made = await apiWrite<Created>("POST", base, body, { key: idem.keyFor(JSON.stringify(body)) });
    if (!made.ok) {
      setPending(null);
      truck.brake({ code: made.error.code, text: fmt.error(made.error.code), retry: () => void send(kind) });
      return setError(made.error);
    }
    const o = made.data;
    let problem: ApiError | null = null;
    if (kind !== "draft") {
      truck.go({ title: t(kind === "approve" ? "truck.orderApproving" : "truck.orderSending"), text: offer.supplierName, code: o.number });
      const sent = await apiWrite<Created>("POST", `${base}/${o.id}/submit`, {}, { key: crypto.randomUUID(), ifMatch: o.version });
      if (!sent.ok) problem = sent.error;
      else if (kind === "approve") {
        const same = o.totalMinor === total.toString() && sent.data.contentHash === o.contentHash;
        const yes = same ? await apiWrite("POST", `${base}/${o.id}/approve`, { revision: o.revision, approvedHash: o.contentHash }, { key: crypto.randomUUID() }) : null;
        if (!yes) problem = { code: "APPROVAL_STALE", message: "" };
        else if (!yes.ok) problem = yes.error;
      }
    }
    // the order exists now: its own page shows where it stands and what is missing
    if (problem) truck.brake({ code: problem.code, title: t("truck.orderHalf"), text: fmt.error(problem.code), number: o.number });
    else truck.arrive({ title: t(kind === "approve" ? "orders.orderApproved" : kind === "submit" ? "orders.submittedForApproval" : "buy.draftSaved"), text: `${offer.supplierName} · ${money(o.totalMinor)}`, code: o.number });
    router.pushFresh(`/app/orders/${o.id}`);
  }

  const ready = now.any && total !== null && now.tooFew.length === 0 && clash.length === 0 && pending === null;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
      <div className="min-w-0 space-y-5">
        <section className="app-card" aria-label={t("buy.what")}>
          <div className="card-head"><h2 className="card-title">{t("buy.what")}</h2></div>
          {now.lines.length === 0 ? <p className="px-5 py-5 text-[13.5px] text-muted sm:px-6">{t("buy.nothing")}</p> : (
            <ul className="divide-y divide-line-soft">
              {now.lines.map((l) => {
                const n = need.get(l.productId);
                const low = now.tooFew.includes(l.productId);
                const other = plan.busy[l.productId];
                return (
                  <li key={l.productId} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto_110px_auto] sm:px-6">
                    <div className="min-w-0">
                      <p className="text-[14px] font-[600]">{l.name}</p>
                      <p className="text-[12.5px] text-muted">{fmt.money(l.unitPriceMinor, offer.currency)} / {fmt.unit(l.baseUnit)}</p>
                      {n && <p className="mt-1 text-[12.5px] text-primary-deep">{n.onHand === null || n.days === null ? t("buy.reasonShort", { qty: fmt.num(n.qty, 0) }) : t("buy.reason", { onHand: fmt.num(n.onHand, 0), days: fmt.num(n.days, 0), qty: fmt.num(n.qty, 0) })}</p>}
                      {n && Number(l.qty) === l.moq && l.moq > n.qty && <p className="text-[12.5px] text-muted">{t("buy.raised", { moq: l.moq })}</p>}
                      {low && <p className="text-[12.5px] font-[560] text-danger">{t("buy.tooFew", { moq: l.moq })}</p>}
                      {other && <p className="text-[12.5px] font-[560] text-danger">{t("buy.busy")} <Link href={`/app/orders/${other.id}`} className="underline">{other.number}</Link></p>}
                    </div>
                    <label className="flex items-center gap-2 text-[13px] text-muted">
                      <input aria-label={t("common.quantityOf", { productName: l.name })} inputMode="numeric" className="input w-24 text-right" value={l.qty} aria-invalid={low || undefined} onChange={(e) => setQty(l.productId, e.target.value)} />
                      <span className="w-12 truncate">{fmt.unit(l.baseUnit)}</span>
                    </label>
                    <p className="num self-center text-right text-[14px] font-[600] max-sm:col-start-1 max-sm:text-left">{/^\d{1,9}$/.test(l.qty.trim()) ? fmt.money((BigInt(l.qty.trim()) * BigInt(l.unitPriceMinor)).toString(), offer.currency) : "—"}</p>
                    <button type="button" className="icon-btn self-center justify-self-end" aria-label={t("buy.remove", { name: l.name })} onClick={() => setBasket((cur) => cur.filter((b) => b.productId !== l.productId))}><Trash2 size={16} /></button>
                  </li>
                );
              })}
            </ul>
          )}
          {others.length > 0 && (
            <div className="border-t border-line-soft px-5 py-4 sm:px-6">
              <label htmlFor="o-add" className="label">{t("buy.add")}</label>
              <select id="o-add" className="input sm:max-w-[360px]" value="" onChange={(e) => { const l = others.find((x) => x.productId === e.target.value); if (l) setBasket((cur) => [...cur, { productId: l.productId, qty: String(Math.max(need.get(l.productId)?.qty ?? 0, l.moq)) }]); }}>
                <option value="">{t("buy.addChoose")}</option>
                {others.map((l) => <option key={l.productId} value={l.productId}>{l.name} · {fmt.money(l.unitPriceMinor, offer.currency)}</option>)}
              </select>
            </div>
          )}
        </section>

        <section className="app-card" aria-label={t("buy.who")}>
          <div className="card-head"><h2 className="card-title">{t("buy.who")}</h2></div>
          <fieldset className="space-y-2 px-5 py-5 sm:px-6">
            <legend className="sr-only">{t("buy.who")}</legend>
            {choices.map(({ o, p }) => (
              <label key={o.id} className={`flex cursor-pointer items-start gap-3 rounded-xl p-3.5 ring-1 transition-colors ${o.id === offerId ? "bg-primary-light/40 ring-primary-soft" : "ring-line-soft hover:bg-canvas"}`}>
                <input type="radio" name="offer" className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-primary)]" checked={o.id === offerId} onChange={() => choose(o.id)} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-[14px] font-[600]">{o.supplierName}{o.id === cheapest && <span className="badge badge-success">{t("buy.cheapest")}</span>}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] text-muted">
                    <span className="inline-flex items-center gap-1"><Truck size={13} />{t("buy.lead", { n: p.leadDays })}</span>
                    <span>{t("buy.fee", { amount: fmt.money(o.shippingFeeMinor, o.currency) })}</span>
                    <span>{t("buy.priceUntil", { at: fmt.day(o.expiresAt) })}</span>
                  </span>
                  {p.lacks.length > 0 && <span className="mt-0.5 block text-[12.5px] text-danger">{t("buy.lacks", { names: p.lacks.map(nameOf).join(", ") })}</span>}
                </span>
                <span className="num shrink-0 text-[14px] font-[640]">{p.total === null || !p.any ? "—" : fmt.money(p.total.toString(), o.currency)}</span>
              </label>
            ))}
            <p className="hint">{t("buy.whoHint")} <Link href="/app/quotes" className="font-[560] text-primary-deep hover:underline">{t("buy.addQuote")}</Link></p>
          </fieldset>
        </section>
      </div>

      <section className="app-card p-5 sm:p-6 lg:sticky lg:top-28" aria-label={t("buy.summary")}>
        <h2 className="card-title">{t("buy.summary")}</h2>
        <dl className="mt-4 space-y-2 text-[13.5px]">
          <div className="flex justify-between gap-4"><dt className="text-muted">{t("orders.goodsTotal")}</dt><dd className="num" data-testid="goods-total">{money(now.goods)}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted">{t("common.deliveryFee")}</dt><dd className="num">{money(offer.shippingFeeMinor)}</dd></div>
          <div className="flex items-baseline justify-between gap-4 border-t border-line-soft pt-3"><dt className="font-[620]">{t("buy.total")}</dt><dd className="num text-[22px] font-[670]" aria-live="polite">{now.any ? money(total) : "—"}</dd></div>
        </dl>
        {checks.length > 0 && (
          <ul className="mt-4 space-y-1.5 border-t border-line-soft pt-4 text-[13px]">
            {checks.map((c) => <li key={c.key} className={`flex gap-2 ${c.ok ? "text-muted" : "font-[560]"}`}>{c.ok ? <CircleCheck size={16} className="mt-px shrink-0 text-success" /> : <CircleAlert size={16} className="mt-px shrink-0 text-warning" />}<span>{c.text}</span></li>)}
          </ul>
        )}
        <div className="mt-5 space-y-4 border-t border-line-soft pt-4">
          <Labeled id="o-date" label={t("common.expectedDeliveryDate")}><input id="o-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Labeled>
          <Labeled id="o-note" label={t("orders.noteToTheSupplier")}><input id="o-note" maxLength={500} className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Labeled>
        </div>
        <div className="mt-5 space-y-2">
          <ErrorBox error={error} />
          {canApprove && canSubmit ? (
            <button type="button" className="btn btn-primary w-full" disabled={!ready || over} onClick={() => void send("approve")}>{pending === "approve" ? t("common.working") : t("buy.approve")}</button>
          ) : canSubmit && (
            <button type="button" className="btn btn-primary w-full" disabled={!ready} onClick={() => void send("submit")}>{pending === "submit" ? t("common.sending") : t("orders.submitToTheStoreOwner")}</button>
          )}
          {canApprove && over && <p className="text-[12.5px] leading-relaxed text-muted">{t("buy.overWhy")} <Link href="/app/treasury" className="font-[560] text-primary-deep hover:underline">{t("buy.overFix")}</Link></p>}
          <button type="button" className="btn btn-quiet w-full" disabled={!ready} onClick={() => void send("draft")}>{pending === "draft" ? t("common.creating") : t("orders.createDraftOrder")}</button>
          <p className="hint text-center">{t(canApprove ? "buy.approveHint" : "buy.submitHint")}</p>
        </div>
      </section>
    </div>
  );
}
