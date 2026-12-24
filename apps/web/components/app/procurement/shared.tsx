import type { ApiError } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/vi";
import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE } from "@/lib/i18n/procurement";

export function ErrorBox({ error }: { error: ApiError | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="alert-error">
      {errorText(error.code)}
    </p>
  );
}

export function OrderStatusBadge({ status }: { status: string }) {
  return <span className={`badge badge-${ORDER_STATUS_TONE[status] ?? "neutral"}`}>{ORDER_STATUS_LABEL[status] ?? status}</span>;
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

export const fmtDay = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("vi-VN") : "—");
export const fmtDateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("vi-VN") : "—");
