"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import type { VaultAction } from "@stockai/chain";
import { Drawer } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { prepareAction, signAndSend, stepOperation, walletErrorKey, WalletError, type OwnerSigner, type Prepared, type SignStep } from "@/lib/client/owner-wallet";
import { KIND_LABEL, OPERATION_LABEL, outcomeKey, REFUSAL_TEXT } from "@/lib/i18n/chain";
import { useI18n } from "@/lib/i18n/client";
import type { I18n } from "@/lib/i18n/core";

/** What a request does, in readable lines. Built from the same fields the signed calls are built from. */
export function actionLines(a: VaultAction, i: I18n): { label: string; value: string; strong?: boolean; mono?: boolean }[] {
  const usdc = (units: string) => i.fmt.money(units, "USDC");
  const at = (seconds: number) => i.fmt.dateTime(new Date(seconds * 1000));
  const { t } = i;
  switch (a.kind) {
    case "CREATE_VAULT": return [{ label: t("wallet.owner"), value: a.owner, mono: true }, { label: t("wallet.executor"), value: a.executor, mono: true }, { label: t("wallet.resolver"), value: a.resolver, mono: true }];
    case "APPROVE_DEPOSIT":
    case "DEPOSIT": return [{ label: t("wallet.toVault"), value: usdc(a.amount), strong: true }];
    case "WITHDRAW": return [{ label: t("wallet.toOwner"), value: usdc(a.amount), strong: true }];
    case "SET_POLICY":
      return [{ label: t("wallet.perOrder"), value: usdc(a.maxOrder) }, { label: t("wallet.perDay"), value: usdc(a.maxDaily) }, { label: t("wallet.per30Days"), value: usdc(a.maxPeriod) }, { label: t("wallet.lockedAtOnce"), value: usdc(a.maxLocked) }];
    case "SET_SUPPLIER":
      return [{ label: t("wallet.recipient"), value: a.supplier, mono: true }, { label: t("common.status"), value: t(a.allowed ? "wallet.allowed" : "wallet.notAllowed"), strong: true }];
    case "SET_EXECUTOR": return [{ label: t("wallet.executor"), value: a.executor, mono: true }];
    case "AUTHORIZE_ORDER":
      return [
        { label: t("wallet.amount"), value: usdc(a.amount), strong: true }, { label: t("wallet.recipient"), value: a.supplier, mono: true }, { label: t("wallet.validUntil"), value: at(a.authExpiry) },
        { label: t("wallet.confirmBy"), value: at(a.confirmDeadline) }, { label: t("wallet.shipBy"), value: at(a.shipDeadline) }, { label: t("wallet.inspectBy"), value: at(a.inspectionDeadline) },
      ];
    case "ACCEPT_RECEIPT":
    case "FUND_ORDER": return [{ label: t("wallet.toSupplier"), value: usdc(a.amount), strong: true }, { label: t("wallet.recipient"), value: a.supplier, mono: true }];
    case "PROPOSE_CANCEL": return [{ label: t("wallet.proposalUntil"), value: at(a.expiry) }];
    case "PROPOSE_SETTLEMENT": return [{ label: t("wallet.toSupplier"), value: usdc(a.supplierAmount), strong: true }, { label: t("wallet.proposalUntil"), value: at(a.expiry) }];
    default: return [];
  }
}

export function Lines({ lines }: { lines: { label: string; value: string; strong?: boolean; mono?: boolean }[] }) {
  return (
    <dl className="divide-y divide-line-soft rounded-xl border border-line-soft text-[13.5px]">
      {lines.map((l) => (
        <div key={l.label} className="flex flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
          <dt className="shrink-0 text-muted">{l.label}</dt>
          <dd className={`min-w-0 sm:text-right ${l.mono ? "break-all font-mono text-[12px]" : "num break-words"} ${l.strong ? "text-[15px] font-[650]" : ""}`}>{l.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Addresses of the vault's own parts: they are checked against what is signed, but the person decides on the lines above them. */
const TECHNICAL = ["wallet.owner", "wallet.executor", "wallet.resolver", "wallet.vault", "wallet.network"];

/** On a phone the progress is below the lines the person has just read. */
const bringIntoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest", behavior: "smooth" });

type Phase = "form" | "preparing" | "review" | SignStep | "done";

/**
 * One owner action: an optional form, then what exactly will be asked, then Circle's window (with a code from the email
 * if the wallet is not open yet), then the result read from the chain. "Done" is shown only when the server found the
 * events of the action on the chain. Two of the actions need two calls; the second is prepared after the first is done.
 */
export function OwnerAction({
  signer, request, label, title, tone = "ghost", icon, disabled, children, note, order, valid = true, onDone,
}: {
  signer: OwnerSigner;
  /** what the server is asked to prepare; read again on every attempt */
  request: () => unknown;
  label: string;
  title?: string;
  tone?: "primary" | "ghost" | "danger";
  icon?: React.ReactNode;
  disabled?: boolean;
  /** fields shown before the review; without them the review opens at once */
  children?: React.ReactNode;
  note?: string;
  /** the order's number, shown on top */
  order?: string;
  valid?: boolean;
  onDone?: () => void;
}) {
  const i18n = useI18n();
  const { t, fmt } = i18n;
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("form");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [second, setSecond] = useState(false);
  const [behind, setBehind] = useState(false);
  const busy = phase === "preparing" || phase === "code" || phase === "confirm" || phase === "check";

  const say = (e: unknown) => {
    const api = e instanceof WalletError ? e.api : undefined;
    const reason = api && !Array.isArray(api.details) ? api.details?.reason : undefined;
    setError(api?.code === "CHAIN_REFUSED" ? t(REFUSAL_TEXT[reason ?? ""] ?? "chain.no.Unknown") : api ? fmt.error(api.code) : t(walletErrorKey(e)));
  };

  async function prepare() {
    setPhase("preparing");
    setError(null);
    setBehind(false);
    try {
      setPrepared(await prepareAction(signer.storeId, request()));
      setPhase("review");
    } catch (e) {
      say(e);
      setPhase("form");
    }
  }

  async function sign() {
    if (!prepared) return;
    setError(null);
    setSlow(false);
    setBehind(false);
    try {
      const op = await signAndSend(signer, prepared, setPhase);
      if (op.state === "CONFIRMED") setBehind(op.vaultBehind);
      if (op.state === "CONFIRMED" && prepared.more && op.vaultBehind) {
        // the first step is done; the second cannot be prepared from old figures
        setPrepared(null);
        setPhase("form");
      } else if (op.state === "CONFIRMED" && prepared.more) {
        setPrepared(null);
        setSecond(true);
        await prepare();
      } else if (op.state === "CONFIRMED") {
        setPhase("done");
        toast(t("wallet.done"));
        onDone?.();
      } else if (op.state === "SUBMITTED") setSlow(true);
      else {
        setError(op.error ? t(outcomeKey(op.error)) : t(OPERATION_LABEL[op.state] ?? op.state));
        setPrepared(null);
        setPhase("form");
      }
    } catch (e) {
      say(e);
      // the request has ended, or is being checked: the next try starts with a fresh check by the server
      setPrepared(null);
      setPhase("form");
    }
    router.refresh();
  }

  function close() {
    if (phase === "review" && prepared) void stepOperation(signer.storeId, prepared.operation.id, { step: "cancel" }).then(() => router.refresh(), () => {});
    // the page has moved on: show the next step, not the place where the button was
    if (phase === "done") requestAnimationFrame(() => document.getElementById("now")?.scrollIntoView({ block: "start", behavior: "smooth" }));
    setOpen(false);
    setPhase("form");
    setPrepared(null);
    setError(null);
    setSlow(false);
    setSecond(false);
    setBehind(false);
  }

  const action = prepared?.operation.action;
  const technical = new Set(TECHNICAL.filter((k) => action?.kind !== "SET_EXECUTOR" || k !== "wallet.executor").map((k) => t(k)));
  const lines = !action || !prepared ? [] : [
    ...actionLines(action, i18n),
    ...(prepared.target.vault ? [{ label: t("wallet.vault"), value: prepared.target.vault, mono: true }] : []),
    { label: t("wallet.network"), value: t(signer.local ? "wallet.networkLocal" : "wallet.networkValue") },
  ];
  const working: Partial<Record<Phase, string>> = { preparing: "wallet.preparing", code: "wallet.waitingForCode", confirm: "wallet.signing", check: "wallet.checking" };
  return (
    <>
      <button type="button" className={`btn btn-${tone}`} disabled={disabled} onClick={() => { setOpen(true); if (!children) void prepare(); }}>
        {icon}
        {label}
      </button>
      <Drawer open={open} onClose={busy && !slow ? () => {} : close} title={title ?? label} description={order ? t("common.order", { number: order }) : undefined}>
        <div className="space-y-5 pb-6">
          {error && <p ref={bringIntoView} role="alert" className="alert-error">{error}</p>}
          {behind && phase === "form" && <p role="status" className="rounded-xl bg-primary-light/60 px-4 py-3 text-[13.5px]">{t("wallet.stepDoneCopying")}</p>}
          {phase === "form" && (
            <>
              {children}
              <div className="flex flex-wrap justify-end gap-2">
                {error && !children ? null : <button type="button" className="btn btn-ghost" onClick={close}>{t("common.cancel")}</button>}
                <button type="button" className="btn btn-primary" disabled={!valid} onClick={() => void prepare()}>{t(error && !children ? "error.tryAgain" : "wallet.continue")}</button>
              </div>
            </>
          )}
          {action && phase !== "done" && (
            <section aria-label={t("wallet.review")} className="space-y-4">
              <div>
                {t(KIND_LABEL[action.kind] ?? action.kind) !== (title ?? label) && <h3 className="text-[15px] font-[640]">{t(KIND_LABEL[action.kind] ?? action.kind)}</h3>}
                <p className="mt-1.5 text-[14px] leading-relaxed">{note ?? t(`wallet.note.${action.kind}`)}</p>
                <p className="hint">{t("wallet.reviewHint")}</p>
                {(prepared.more || second) && <p className="mt-1 text-[13px] font-[580]">{t(second ? "wallet.stepTwo" : "wallet.stepOne")}</p>}
              </div>
              <Lines lines={[...lines.filter((l) => !technical.has(l.label)), { label: t("wallet.fee"), value: t("wallet.feeValue") }]} />
              <details className="rounded-xl border border-line-soft px-4 py-3">
                <summary className="cursor-pointer text-[13px] font-[560] text-muted">{t("wallet.technical")}</summary>
                <div className="pt-3"><Lines lines={lines.filter((l) => technical.has(l.label))} /></div>
              </details>
              {phase === "review" && (
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className="btn btn-primary" onClick={() => void sign()}><ShieldCheck size={16} />{t("wallet.sign")}</button>
                </div>
              )}
            </section>
          )}
          {busy && (
            <div ref={bringIntoView} role="status" className="flex gap-2.5 rounded-xl bg-primary-light/60 px-4 py-3 text-[13.5px]"><Loader2 size={17} className="mt-0.5 shrink-0 animate-spin text-primary" />
              <div><p className="font-[560]">{t(slow ? "wallet.checkingLong" : working[phase]!)}</p>{phase === "check" && !slow && <p className="mt-0.5 text-muted">{t("wallet.checkingHint")}</p>}</div>
            </div>
          )}
          {phase === "done" && (
            <div className="space-y-5">
              <p role="status" className="flex items-center gap-2 text-[14px] font-[580]"><CheckCircle2 size={18} className="shrink-0 text-success" />{t("wallet.done")}</p>
              <p className="text-[13.5px] text-muted">{t(behind ? "wallet.doneCopying" : "wallet.doneNext")}</p>
              <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={close}>{t("wallet.seeNext")}</button></div>
            </div>
          )}
        </div>
      </Drawer>
    </>
  );
}
