"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { Form } from "@/components/ui/Form";
import { SendText } from "@/components/ui/SendText";
import { useToast } from "@/components/ui/Toast";
import { ErrorBox, Labeled } from "./shared";

type LinkInfo = { url: string; zaloText: string; expiresAt: string } | null;

/** One press makes the confirmation link and the message around it; the person sends it from their own phone or mail. */
export function SupplierLinkPanel({ storeId, orderId, hasLiveLink, contact, subject, sent, followed, flags }: { /** an answered link of this revision still opens the order */ followed?: boolean; /** the supplier already answered through a link, which still opens this order */ sent?: boolean; storeId: string; orderId: string; hasLiveLink: boolean; contact: { email: string | null; phone: string | null }; subject: string; flags: { create: boolean; revoke: boolean } }) {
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

  const again = hasLiveLink || Boolean(sent);
  const make = (
    <div className="space-y-3">
      <button type="button" className={`btn btn-${again ? "ghost" : "primary"}`} disabled={busy} onClick={create}>
        {t(busy ? "common.creating" : again ? "orders.createANewLinkReplacesThe" : "orders.createConfirmationLink")}
      </button>
      <details>
        <summary className="cursor-pointer text-[12.5px] text-muted hover:text-ink">{t("link.lifetime")}</summary>
        <div className="mt-2 max-w-56">
          <Labeled id="link-hours" label={t("orders.linkValidFor")}>
            <select id="link-hours" className="input" value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="24">{t("orders.24Hours")}</option>
              <option value="72">{t("orders.3Days")}</option>
              <option value="168">{t("orders.7Days")}</option>
            </select>
          </Labeled>
        </div>
      </details>
    </div>
  );
  return (
    <div className="space-y-4">
      <ErrorBox error={error} />
      {info && (
        <div className="space-y-4 rounded-xl border border-primary-soft/60 p-4">
          <p className="text-[14px] font-[600]">{t("link.sendNow")}</p>
          <SendText text={info.zaloText} subject={subject} email={contact.email} phone={contact.phone} />
          <pre role="region" tabIndex={0} className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-canvas px-3 py-2.5 font-sans text-[13px] leading-relaxed" aria-label={t("orders.messageToSend")}>{info.zaloText}</pre>
          <Labeled id="link-url" label={t("link.only")} hint={t("orders.expiresShownOnlyOnce", { value: fmt.dateTime(info.expiresAt) })}>
            <input id="link-url" readOnly value={info.url} className="input" onFocus={(e) => e.currentTarget.select()} />
          </Labeled>
        </div>
      )}
      {flags.create && (info ? null : again ? <><p className="text-[13px] leading-relaxed text-muted">{t(sent ? "link.reuse" : "link.lost")}</p>{make}</> : make)}
      {flags.revoke && (hasLiveLink || followed) ? (
        <div className="space-y-1.5">
          <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={revoke}>
            {t("orders.revokeTheCurrentLink")}
          </button>
          {followed && <p className="hint">{t("link.revokeFollowed")}</p>}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The owner records what the supplier said on the phone or in a message. It is stored as OWNER_PHONE,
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
