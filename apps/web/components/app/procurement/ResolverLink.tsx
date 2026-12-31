"use client";

import { useState } from "react";
import { apiWrite, type ApiError } from "@/lib/client/api";
import { useRouter } from "@/lib/client/router";
import { useToast } from "@/components/ui/Toast";
import { useI18n } from "@/lib/i18n/client";
import { ErrorBox, Labeled } from "./shared";

/**
 * The link the independent resolver opens. It shows one dispute; deciding needs the resolver's own wallet. It is shown
 * once: a new one replaces it, and it can be revoked. `live` is the link that works now, if there is one.
 */
export function ResolverLink({ storeId, disputeId, live }: { storeId: string; disputeId: string; live: { expiresAt: string } | null }) {
  const { t, fmt } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [made, setMade] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function change<T>(method: "POST" | "DELETE", done: (data: T) => void) {
    setBusy(true);
    setError(null);
    const r = await apiWrite<T>(method, `/api/v1/stores/${storeId}/disputes/${disputeId}/resolver-link`, method === "POST" ? {} : undefined, { key: crypto.randomUUID() });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    done(r.data);
    router.refresh();
  }
  const create = () => change<{ url: string; expiresAt: string }>("POST", setMade);
  const revoke = () => change("DELETE", () => {
    setMade(null);
    toast(t("orders.linkRevoked"));
  });
  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      {made ? (
        <>
          <Labeled id={`resolver-${disputeId}`} label={t("escrow.resolverLink")} hint={`${t("escrow.resolverLinkHint")} ${t("orders.expiresShownOnlyOnce", { value: fmt.dateTime(made.expiresAt) })}`}>
            <input id={`resolver-${disputeId}`} readOnly value={made.url} className="input" onFocus={(e) => e.currentTarget.select()} />
          </Labeled>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(made.url).then(() => toast(t("common.copied")))}>{t("treasury.copy")}</button>
        </>
      ) : (
        <>
          {live && <p className="text-[13px] leading-relaxed text-muted">{t("escrow.resolverLive", { value: fmt.dateTime(live.expiresAt) })}</p>}
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={create}>{t(live ? "orders.createANewLinkReplacesThe" : "escrow.resolverCreate")}</button>
        </>
      )}
      {(made || live) && <button type="button" className="btn btn-quiet btn-sm" disabled={busy} onClick={revoke}>{t("orders.revokeTheCurrentLink")}</button>}
    </div>
  );
}
