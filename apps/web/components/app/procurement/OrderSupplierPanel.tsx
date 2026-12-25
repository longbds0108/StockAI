"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

type LinkInfo = { url: string; zaloText: string; expiresAt: string } | null;

/** Creates a one-time confirmation link (valid for chosen hours) and the message to copy or open in the mail or SMS app. No paid API is used. */
export function SupplierLinkPanel({ storeId, orderId, hasLiveLink, contact, subject, flags }: { storeId: string; orderId: string; hasLiveLink: boolean; contact: { email: string | null; phone: string | null }; subject: string; flags: { create: boolean; revoke: boolean } }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [info, setInfo] = useState<LinkInfo>(null);
  const [hours, setHours] = useState("168");

  async function create() {
    setBusy(true);
    setError(null);
    const r = await apiWrite<{ url: string; zaloText: string; expiresAt: string }>(
      "POST",
      `/api/v1/stores/${storeId}/orders/${orderId}/supplier-link`,
      { hours },
      { key: idem.keyFor(`link:${orderId}:${hours}:${Date.now()}`) },
    );
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setInfo(r.data);
    toast(t("orders.linkCreatedCopyItAndSend"));
    router.refresh();
  }

  async function revoke() {
    setBusy(true);
    setError(null);
    const r = await apiWrite("DELETE", `/api/v1/stores/${storeId}/orders/${orderId}/supplier-link`, undefined, { key: idem.keyFor(`revoke:${orderId}:${Date.now()}`) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    setInfo(null);
    toast(t("orders.linkRevoked"));
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      {flags.create ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="sm:w-56">
            <Labeled id="link-hours" label={t("orders.linkValidFor")}>
              <select id="link-hours" className="input" value={hours} onChange={(e) => setHours(e.target.value)}>
                <option value="24">{t("orders.24Hours")}</option>
                <option value="72">{t("orders.3Days")}</option>
                <option value="168">{t("orders.7Days")}</option>
              </select>
            </Labeled>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={create}>
            {busy ? t("common.creating") : hasLiveLink ? t("orders.createANewLinkReplacesThe") : t("orders.createConfirmationLink")}
          </button>
        </div>
      ) : null}
      {info ? (
        <div className="space-y-3 rounded-xl border border-line-soft p-4">
          <Labeled id="link-url" label={t("orders.linkForTheSupplier")} hint={t("orders.expiresShownOnlyOnce", { value: fmt.dateTime(info.expiresAt) })}>
            <input id="link-url" readOnly value={info.url} className="input" onFocus={(e) => e.currentTarget.select()} />
          </Labeled>
          <Labeled id="link-zalo" label={t("orders.messageToSend")}>
            <textarea id="link-zalo" readOnly rows={8} value={info.zaloText} className="input font-mono text-[12.5px]" />
          </Labeled>
          <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(info.zaloText).then(() => toast(t("orders.messageCopied")))}>
            {t("orders.copyMessage")}
          </button>
          {/* the device's own mail and message apps; StockAI sends nothing itself */}
          <a className="btn btn-ghost btn-sm" href={`mailto:${encodeURIComponent(contact.email ?? "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(info.zaloText)}`}>{t("orders.openInEmail")}</a>
          <a className="btn btn-ghost btn-sm" href={`sms:${(contact.phone ?? "").replace(/[^+\d]/g, "")}?&body=${encodeURIComponent(info.zaloText)}`}>{t("orders.openInSms")}</a>
          </div>
        </div>
      ) : null}
      {flags.revoke && hasLiveLink ? (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={revoke}>
          {t("orders.revokeTheCurrentLink")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * The owner records what the supplier said on the phone or Zalo. It is stored as OWNER_PHONE,
 * separate from an answer the supplier gave through the link.
 */
export function OwnerAnswerForm({ storeId, orderId }: { storeId: string; orderId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = {
      decision: String(fd.get("decision") ?? "CONFIRMED"),
      reference: String(fd.get("reference") ?? "").trim(),
      note: String(fd.get("note") ?? "").trim() || null,
    };
    setBusy(true);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/orders/${orderId}/supplier-answer`, body, { key: idem.keyFor(JSON.stringify(body)) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    idem.reset();
    toast(t("orders.theSupplierSAnswerWasRecorded"));
    router.refresh();
  }

  return (
    <Form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      <ErrorBox error={error} />
      <Labeled id="oa-decision" label={t("orders.supplierSAnswer")}>
        <select id="oa-decision" name="decision" className="input" defaultValue="CONFIRMED">
          <option value="CONFIRMED">{t("common.confirmOrder")}</option>
          <option value="REJECTED">{t("orders.declineOrder")}</option>
        </select>
      </Labeled>
      <Labeled id="oa-ref" label={t("orders.noteAboutTheCallOrMessage")} hint={t("orders.exampleCalledAt1030Hung")}>
        <input id="oa-ref" name="reference" required minLength={3} maxLength={200} className="input" />
      </Labeled>
      <div className="sm:col-span-2">
        <button type="submit" disabled={busy} className="btn btn-ghost">
          {busy ? t("common.recording") : t("orders.recordAnswer")}
        </button>
      </div>
    </Form>
  );
}
