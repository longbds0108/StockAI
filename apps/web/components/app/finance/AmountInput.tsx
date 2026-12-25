"use client";

import { CURRENCY_CODES } from "@stockai/shared";
import { useI18n } from "@/lib/i18n/client";

/** An amount and its currency, typed together. The parent turns the text into minor units with fmt.parseMoney. */
export function AmountInput({ id, label, hint, value, currency, onValue, onCurrency, autoFocus }: {
  id: string; label: string; hint?: string; value: string; currency: string;
  onValue: (v: string) => void; onCurrency: (c: string) => void; autoFocus?: boolean;
}) {
  const { t, fmt } = useI18n();
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <div className="flex gap-2">
        <input id={id} inputMode="decimal" autoComplete="off" className="input num min-w-0 flex-1" value={value} onChange={(e) => onValue(e.target.value)} placeholder={fmt.number(currency === "VND" ? 10000 : 1.5)} autoFocus={autoFocus} />
        <select aria-label={t("region.priceCurrency")} className="input !w-[104px] shrink-0" value={currency} onChange={(e) => onCurrency(e.target.value)}>
          {CURRENCY_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}
