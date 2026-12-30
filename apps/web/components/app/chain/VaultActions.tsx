"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { ArrowDownToLine, ArrowUpFromLine, RefreshCw, Scale, SlidersHorizontal, Snowflake, Vault } from "lucide-react";
import { AmountInput } from "@/components/app/finance/AmountInput";
import { useToast } from "@/components/ui/Toast";
import { apiWrite } from "@/lib/client/api";
import { checkOperation, stepOperation, WalletError, type OwnerSigner } from "@/lib/client/owner-wallet";
import { DIFFERENCE_LABEL } from "@/lib/i18n/chain";
import { useI18n } from "@/lib/i18n/client";
import { OwnerAction } from "./OwnerAction";

export function CreateVault({ signer }: { signer: OwnerSigner }) {
  const { t } = useI18n();
  return <OwnerAction signer={signer} label={t("treasury.createVault")} tone="primary" icon={<Vault size={16} />} request={() => ({ kind: "CREATE_VAULT" })} />;
}

function MoveMoney({ signer, kind, availableMinor, disabled, startMinor }: { signer: OwnerSigner; kind: "DEPOSIT" | "WITHDRAW"; availableMinor: string | null; disabled?: boolean; startMinor?: string }) {
  const { t, fmt } = useI18n();
  const [text, setText] = useState(startMinor ? fmt.moneyInput(startMinor, "USDC") : "");
  const minor = fmt.parseMoney(text, "USDC");
  const amount = availableMinor === null ? t("treasury.balanceUnknown") : fmt.money(availableMinor, "USDC");
  const deposit = kind === "DEPOSIT";
  return (
    <OwnerAction
      signer={signer}
      disabled={disabled}
      tone={deposit ? "primary" : "ghost"}
      label={t(deposit ? "treasury.deposit" : "treasury.withdraw")}
      icon={deposit ? <ArrowDownToLine size={16} /> : <ArrowUpFromLine size={16} />}
      valid={minor !== null && minor !== "0"}
      request={() => ({ kind, amountMinor: minor })}
      onDone={() => setText("")}
    >
      <AmountInput id={`vault-${kind.toLowerCase()}`} label={t("wallet.amount")} hint={t(deposit ? "treasury.depositHint" : "treasury.withdrawHint", { amount })} value={text} onValue={setText} autoFocus />
    </OwnerAction>
  );
}
export const Deposit = (p: Omit<React.ComponentProps<typeof MoveMoney>, "kind">) => <MoveMoney kind="DEPOSIT" {...p} />;
export const Withdraw = (p: Omit<React.ComponentProps<typeof MoveMoney>, "kind">) => <MoveMoney kind="WITHDRAW" {...p} />;

type Limits = { maxOrderMinor: string; maxDailyMinor: string; maxPeriodMinor: string; maxLockedMinor: string };
/** `ceilings`: only for a vault that has some; every other vault takes whatever the owner decides. */
export function ChangeLimits({ signer, now, ceilings }: { signer: OwnerSigner; now: Limits & { freeMinor: string }; ceilings: Limits | null }) {
  const { t, fmt } = useI18n();
  // nothing set yet: start from the money in the vault, which one order may then use up; the owner reads, changes and signs it
  const unset = now.maxOrderMinor === "0";
  const month = (BigInt(now.freeMinor) * 4n).toString();
  const from = !unset ? now : (ceilings ?? { maxOrderMinor: now.freeMinor, maxDailyMinor: now.freeMinor, maxPeriodMinor: month, maxLockedMinor: now.freeMinor });
  const money = (v: string) => fmt.moneyInput(v, "USDC");
  const [v, setV] = useState({ maxOrderMinor: money(from.maxOrderMinor), maxDailyMinor: money(from.maxDailyMinor), maxPeriodMinor: money(from.maxPeriodMinor), maxLockedMinor: money(from.maxLockedMinor) });
  const minor = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fmt.parseMoney(x, "USDC")])) as Record<keyof Limits, string | null>;
  const field = (k: keyof Limits, label: string) => <AmountInput id={`limit-${k}`} label={t(label)} hint={ceilings ? `≤ ${fmt.money(ceilings[k], "USDC")}` : undefined} value={v[k]} onValue={(x) => setV((old) => ({ ...old, [k]: x }))} />;
  return (
    <OwnerAction signer={signer} label={t(unset ? "treasury.setLimits" : "treasury.changeLimits")} tone={unset ? "primary" : "ghost"} icon={<SlidersHorizontal size={16} />} valid={Object.values(minor).every((x) => x !== null && x !== "0")} request={() => ({ kind: "SET_POLICY", ...minor })}>
      <p className="hint">{t(ceilings ? "treasury.limitsCeiling" : unset ? "treasury.limitsSuggested" : "treasury.limitsHint", { order: ceilings && fmt.money(ceilings.maxOrderMinor, "USDC") })}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("maxOrderMinor", "wallet.perOrder")}
        {field("maxDailyMinor", "wallet.perDay")}
        {field("maxPeriodMinor", "wallet.per30Days")}
        {field("maxLockedMinor", "wallet.lockedAtOnce")}
      </div>
    </OwnerAction>
  );
}

export function FreezeSwitch({ signer, frozen }: { signer: OwnerSigner; frozen: boolean }) {
  const { t } = useI18n();
  return <OwnerAction key={String(frozen)} signer={signer} label={t(frozen ? "treasury.unfreeze" : "treasury.freeze")} tone={frozen ? "ghost" : "danger"} icon={<Snowflake size={16} />} request={() => ({ kind: frozen ? "UNFREEZE" : "FREEZE" })} />;
}

export function SwitchWorker({ signer }: { signer: OwnerSigner }) {
  const { t } = useI18n();
  return <OwnerAction signer={signer} label={t("treasury.workerSwitch")} request={() => ({ kind: "SET_EXECUTOR" })} />;
}

/** The vault pays a supplier only after the owner checked the address with them and signed for it. */
export function SupplierWalletSwitch({ signer, wallet, tone }: { signer: OwnerSigner; tone?: "primary"; wallet: { id: string; address: string; status: string; allowed: boolean } }) {
  const { t } = useI18n();
  const [checked, setChecked] = useState(false);
  if (wallet.allowed) return <OwnerAction signer={signer} label={t("treasury.remove")} request={() => ({ kind: "SET_SUPPLIER", supplierWalletId: wallet.id, allowed: false })} />;
  return (
    <OwnerAction signer={signer} label={t("treasury.allow")} tone={tone} disabled={wallet.status !== "VERIFIED"} valid={checked} request={() => ({ kind: "SET_SUPPLIER", supplierWalletId: wallet.id, allowed: true, confirmedByPhone: checked })}>
      <p className="break-all rounded-lg bg-canvas px-4 py-3 font-mono text-[13px]">{wallet.address}</p>
      <label className="flex items-start gap-3 text-[14px]">
        <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span>{t("treasury.phoneCheck")}<span className="hint block">{t("treasury.phoneCheckHint")}</span></span>
      </label>
    </OwnerAction>
  );
}

/** Reads the chain now. Without it, the payment worker brings the copy up to date by itself. */
export function SyncButton({ storeId }: { storeId: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/chain/sync`, {}, { key: crypto.randomUUID() });
    setBusy(false);
    if (!r.ok) return setError(fmt.error(r.error.code));
    toast(t("treasury.refreshed"));
    router.refresh();
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={run}><RefreshCw size={15} className={busy ? "animate-spin" : ""} />{t(busy ? "treasury.refreshing" : "treasury.refresh")}</button>
      {error && <span role="alert" className="text-[12.5px] text-danger">{error}</span>}
    </div>
  );
}

type Difference = { kind: string; orderNumber?: string; stored?: string; onChain?: string };
export function ReconcileButton({ storeId }: { storeId: string }) {
  const { t, fmt } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ block: string; differences: Difference[] } | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    setResult(null);
    const r = await apiWrite<{ block: string; differences: Difference[] }>("POST", `/api/v1/stores/${storeId}/chain/reconcile`, {}, { key: crypto.randomUUID() });
    setBusy(false);
    if (!r.ok) return setError(fmt.error(r.error.code));
    setResult(r.data);
  }
  return (
    <div className="space-y-3">
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={run}><Scale size={15} />{t(busy ? "treasury.refreshing" : "treasury.reconcile")}</button>
      {error && <p role="alert" className="alert-error">{error}</p>}
      {result && (result.differences.length === 0 ? (
        <p role="status" className="text-[13px] text-muted">{t("treasury.reconcileOk", { block: result.block })}</p>
      ) : (
        <div role="alert" className="alert-error">
          <p>{t("treasury.reconcileBad", { n: result.differences.length, block: result.block })}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {result.differences.map((d, i) => (
              <li key={i}>{t(DIFFERENCE_LABEL[d.kind.startsWith("STATE_") ? "STATE" : d.kind] ?? d.kind)}{d.orderNumber ? ` · ${d.orderNumber}` : ""}{d.stored !== undefined ? ` · ${d.stored} ≠ ${d.onChain}` : ""}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** For a request whose result is not known yet, or stayed unclear. */
export function OperationButtons({ storeId, id, state }: { storeId: string; id: string; state: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!["SUBMITTED", "NEEDS_REVIEW", "CREATED", "SIGNING"].includes(state)) return null;
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      router.refresh();
    } catch (e) {
      setError(fmt.error(e instanceof WalletError && e.api ? e.api.code : "NETWORK"));
    }
    setBusy(false);
  }
  const waiting = state === "CREATED" || state === "SIGNING";
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      {!waiting && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => run(() => checkOperation(storeId, id))}>{t("treasury.checkAgain")}</button>}
      {waiting && <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={() => run(() => stepOperation(storeId, id, { step: "cancel" }))}>{t("common.cancel")}</button>}
      {state === "NEEDS_REVIEW" && <button type="button" className="btn btn-quiet btn-sm" title={t("treasury.dismissHint")} disabled={busy} onClick={() => run(() => stepOperation(storeId, id, { step: "dismiss" }))}>{t("treasury.dismiss")}</button>}
      {state === "NEEDS_REVIEW" && <span className="text-[12px] text-muted">{t("treasury.dismissHint")}</span>}
      {error && <span role="alert" className="text-[12.5px] text-danger">{error}</span>}
    </div>
  );
}
