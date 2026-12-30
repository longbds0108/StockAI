"use client";

import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { PiggyBank } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey } from "@/lib/client/api";
import { useI18n } from "@/lib/i18n/client";
import { AmountInput } from "./AmountInput";

/** The owner says how much is set aside for stock, and how much of it is never to be suggested. */
export function BudgetForm({ storeId, budget }: { storeId: string; budget: { availableMinor: string | null; reserveMinor: string | null; note: string | null; version: number; source: "VAULT" | "OWNER" | null } }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState(budget.source === "OWNER" ? fmt.moneyInput(budget.availableMinor, "USDC") : "");
  const [reserve, setReserve] = useState(fmt.moneyInput(budget.reserveMinor, "USDC"));
  const [note, setNote] = useState(budget.note ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    // with a vault only the reserve matters; the typed figure may stay empty then
    const availableMinor = fmt.parseMoney(available || (budget.source === "VAULT" ? "0" : ""), "USDC");
    const reserveMinor = fmt.parseMoney(reserve || "0", "USDC");
    if (availableMinor === null || reserveMinor === null) return setError(fmt.error("AMOUNT_UNCLEAR"));
    const body = { availableMinor, reserveMinor, note: note.trim(), expectedVersion: budget.version };
    setPending(true);
    setError(null);
    const r = await apiWrite("PUT", `/api/v1/stores/${storeId}/budget`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!r.ok) return setError(fmt.error(r.error.code));
    idem.reset();
    toast(t("budget.saved"));
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button type="button" className={`btn btn-sm btn-${budget.source === null ? "primary" : "ghost"}`} onClick={() => setOpen(true)}><PiggyBank size={15} />{t("budget.edit")}</button>
      <Drawer open={open} onClose={() => setOpen(false)} title={t("budget.edit")}>
        <Form onSubmit={onSubmit} noValidate className="space-y-5 pb-6">
          {error && <p role="alert" className="alert-error">{error}</p>}
          <AmountInput id="budget-available" label={t("budget.available")} hint={t(budget.source === "VAULT" ? "budget.availableVaultHint" : "budget.availableHint")} value={available} onValue={setAvailable} />
          <AmountInput id="budget-reserve" label={t("budget.reserve")} hint={t("budget.reserveHint")} value={reserve} onValue={setReserve} />
          <div>
            <label htmlFor="budget-note" className="label">{t("common.note")}</label>
            <input id="budget-note" className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="flex justify-end"><button type="submit" className="btn btn-primary" disabled={pending}>{t(pending ? "common.saving" : "common.saveChanges")}</button></div>
        </Form>
      </Drawer>
    </>
  );
}
