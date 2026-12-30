"use client";

import { useI18n } from "@/lib/i18n/client";

/** An amount in USDC. The parent turns the text into minor units with fmt.parseMoney. */
export function AmountInput({ id, label, hint, value, onValue, autoFocus }: { id: string; label: string; hint?: string; value: string; onValue: (v: string) => void; autoFocus?: boolean }) {
  const { fmt } = useI18n();
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <input id={id} inputMode="decimal" autoComplete="off" className="input num !pr-16" value={value} onChange={(e) => onValue(e.target.value)} placeholder={fmt.number(1.5)} data-autofocus={autoFocus || undefined} />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-[13px] text-muted">USDC</span>
      </div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}
