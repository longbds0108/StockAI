"use client";

import { useState } from "react";
import { FileSignature } from "lucide-react";
import { AmountInput } from "@/components/app/finance/AmountInput";
import type { OwnerSigner } from "@/lib/client/owner-wallet";
import { useI18n } from "@/lib/i18n/client";
import { OwnerAction } from "./OwnerAction";

type P = { signer: OwnerSigner; orderId: string; number: string };

/** The owner chooses only two time limits; amount and address come from the approved order and the proved wallet. */
export function AuthorizeOrder({ signer, orderId, number, again }: P & { again: boolean }) {
  const { t } = useI18n();
  const [confirmHours, setConfirmHours] = useState("48");
  const [inspectionDays, setInspectionDays] = useState("3");
  return (
    <OwnerAction signer={signer} order={number} tone="primary" icon={<FileSignature size={16} />} label={t(again ? "escrow.authorizeAgain" : "escrow.authorize")} request={() => ({ kind: "AUTHORIZE_ORDER", orderId, confirmHours: Number(confirmHours), inspectionDays: Number(inspectionDays) })}>
      <p className="text-[13.5px] leading-relaxed text-muted">{t("escrow.formHint")}</p>
      <div>
        <label htmlFor="escrow-confirm" className="label">{t("escrow.confirmHours")}</label>
        <select id="escrow-confirm" className="input" value={confirmHours} onChange={(e) => setConfirmHours(e.target.value)}>
          {["12", "24", "48", "72", "168"].map((n) => <option key={n} value={n}>{t("escrow.hours", { n })}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="escrow-inspect" className="label">{t("escrow.inspectionDays")}</label>
        <select id="escrow-inspect" className="input" value={inspectionDays} onChange={(e) => setInspectionDays(e.target.value)}>
          {["1", "2", "3", "5", "7", "14"].map((n) => <option key={n} value={n}>{t("escrow.daysN", { n })}</option>)}
        </select>
      </div>
    </OwnerAction>
  );
}

const PLAIN = {
  REVOKE_ORDER: { label: "escrow.revoke", tone: "ghost" }, ACCEPT_RECEIPT: { label: "escrow.accept", tone: "primary" }, REFUND_EXPIRED: { label: "escrow.refund", tone: "primary" }, ESCALATE_OVERDUE: { label: "escrow.escalate", tone: "primary" },
  OPEN_DISPUTE: { label: "escrow.dispute", tone: "primary" }, PROPOSE_CANCEL: { label: "escrow.proposeCancel", tone: "ghost" }, ACCEPT_CANCEL: { label: "escrow.acceptCancel", tone: "primary" },
} as const;
export function EscrowStep({ signer, orderId, number, kind, tone, warning }: P & { kind: keyof typeof PLAIN; tone?: "primary" | "ghost"; warning?: string }) {
  const { t } = useI18n();
  const p = PLAIN[kind];
  return <OwnerAction signer={signer} order={number} tone={tone ?? p.tone} label={t(p.label)} note={warning} request={() => ({ kind, orderId })} />;
}

export function ProposeSplit({ signer, orderId, number, totalMinor }: P & { totalMinor: string }) {
  const { t, fmt } = useI18n();
  const [text, setText] = useState("");
  const minor = fmt.parseMoney(text, "USDC");
  return (
    <OwnerAction signer={signer} order={number} label={t("escrow.proposeSplit")} valid={minor !== null && BigInt(minor) <= BigInt(totalMinor)} request={() => ({ kind: "PROPOSE_SETTLEMENT", orderId, supplierAmountMinor: minor })}>
      <AmountInput id="escrow-split" label={t("escrow.splitLabel")} hint={t("escrow.splitHint", { total: fmt.money(totalMinor, "USDC") })} value={text} onValue={setText} autoFocus />
    </OwnerAction>
  );
}
