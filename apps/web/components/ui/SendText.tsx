"use client";

import { useSyncExternalStore } from "react";
import { Copy, Mail, MessageSquare, Share2 } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { useToast } from "./Toast";

const noChange = () => () => {};

/** Hands a message to the person's own apps: the phone's share sheet (Zalo, Messenger…), copy, email or SMS. StockAI sends nothing itself. */
export function SendText({ text, subject, email, phone }: { text: string; subject: string; email?: string | null; phone?: string | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const canShare = useSyncExternalStore(noChange, () => typeof navigator.share === "function", () => false);
  const body = encodeURIComponent(text);
  return (
    <div className="flex flex-wrap gap-2">
      {/* closing the share sheet without choosing is not a problem to report */}
      {canShare && <button type="button" className="btn btn-primary" onClick={() => void navigator.share({ title: subject, text }).catch(() => {})}><Share2 size={16} />{t("send.share")}</button>}
      <button type="button" className={`btn btn-${canShare ? "ghost" : "primary"}`} onClick={() => navigator.clipboard?.writeText(text).then(() => toast(t("orders.messageCopied")), () => toast(t("send.copyFailed"), "error"))}><Copy size={16} />{t("orders.copyMessage")}</button>
      <a className="btn btn-ghost" href={`mailto:${encodeURIComponent(email ?? "")}?subject=${encodeURIComponent(subject)}&body=${body}`}><Mail size={16} />{t("orders.openInEmail")}</a>
      <a className="btn btn-ghost" href={`sms:${(phone ?? "").replace(/[^+\d]/g, "")}?&body=${body}`}><MessageSquare size={16} />{t("orders.openInSms")}</a>
    </div>
  );
}
