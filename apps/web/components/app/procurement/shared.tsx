"use client";

import { useI18n } from "@/lib/i18n/client";
import type { ApiError } from "@/lib/client/api";
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE, PAYMENT_STATUS_LABEL, PAYMENT_STATUS_TONE } from "@/lib/i18n/procurement";

/** An amount typed in a form that is not a clear number in the chosen currency. */
export const INVALID_AMOUNT: ApiError = { code: "AMOUNT_UNCLEAR", message: "" };

export function ErrorBox({ error }: { error: ApiError | null }) {
  const { fmt } = useI18n();
  if (!error) return null;
  return (
    <p role="alert" className="alert-error">
      {fmt.error(error.code)}
    </p>
  );
}

export function OrderStatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  return <span className={`badge badge-${ORDER_STATUS_TONE[status] ?? "neutral"}`}>{t(ORDER_STATUS_LABEL[status] ?? status)}</span>;
}

export function PaymentStatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  return <span className={`badge badge-${PAYMENT_STATUS_TONE[status] ?? "neutral"}`}>{t(PAYMENT_STATUS_LABEL[status] ?? status)}</span>;
}

export function Labeled({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      {children}
      {hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

