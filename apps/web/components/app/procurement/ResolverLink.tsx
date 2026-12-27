"use client";

import { useState } from "react";
import { apiWrite, type ApiError } from "@/lib/client/api";
import { useToast } from "@/components/ui/Toast";
import { useI18n } from "@/lib/i18n/client";
import { ErrorBox, Labeled } from "./shared";

/** The link the independent resolver opens. It shows one dispute; deciding needs the resolver's own wallet. */
export function ResolverLink({ storeId, disputeId }: { storeId: string; disputeId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function get() {
    setBusy(true);
    setError(null);
    const r = await apiWrite<{ url: string }>("POST", `/api/v1/stores/${storeId}/disputes/${disputeId}/resolver-link`, {}, { key: crypto.randomUUID() });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setUrl(r.data.url);
  }
  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      {url ? (
        <>
          <Labeled id={`resolver-${disputeId}`} label={t("escrow.resolverLink")} hint={t("escrow.resolverLinkHint")}>
            <input id={`resolver-${disputeId}`} readOnly value={url} className="input" onFocus={(e) => e.currentTarget.select()} />
          </Labeled>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(url).then(() => toast(t("common.copied")))}>{t("treasury.copy")}</button>
        </>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={get}>{t("escrow.resolverCreate")}</button>
      )}
    </div>
  );
}
