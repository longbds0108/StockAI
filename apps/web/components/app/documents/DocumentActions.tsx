"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { Keyboard, RotateCcw, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { apiWrite } from "@/lib/client/api";

type Action = "retry" | "manual" | "discard";
const DONE: Record<Action, string> = { retry: "documents.queuedForAnotherRead", manual: "documents.manualEntryOpened", discard: "documents.documentDiscarded" };

/** Recovery actions for a document: read again, type it in by hand, or set it aside. */
export function DocumentActions({ storeId, documentId, actions }: { storeId: string; documentId: string; actions: Action[] }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askDiscard, setAskDiscard] = useState(false);

  async function run(a: Action) {
    setPending(a);
    setError(null);
    const r = await apiWrite("POST", `/api/v1/stores/${storeId}/documents/${documentId}/${a}`, {}, { key: crypto.randomUUID() });
    setPending(null);
    setAskDiscard(false);
    if (!r.ok) return setError(fmt.error(r.error.code));
    toast(t(DONE[a]));
    router.refresh();
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {actions.includes("retry") && (
          <button type="button" className="btn btn-primary btn-sm" disabled={pending !== null} onClick={() => void run("retry")}>
            <RotateCcw size={15} /> {pending === "retry" ? t("documents.queuing") : t("documents.readAgain")}
          </button>
        )}
        {actions.includes("manual") && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending !== null} onClick={() => void run("manual")}>
            <Keyboard size={15} />{" "}{t("common.manualEntry")}
          </button>
        )}
        {actions.includes("discard") && (
          <button type="button" className="btn btn-quiet btn-sm" disabled={pending !== null} onClick={() => setAskDiscard(true)}>
            <Trash2 size={15} />{" "}{t("common.discardDocument")}
          </button>
        )}
      </div>
      {error && <p className="alert-error mt-3" role="alert">{error}</p>}
      <ConfirmDialog
        open={askDiscard}
        title={t("documents.discardThisDocument")}
        confirmLabel={t("common.discardDocument")}
        tone="danger"
        pending={pending === "discard"}
        onConfirm={() => void run("discard")}
        onCancel={() => setAskDiscard(false)}
      >
        <p className="text-[13px] text-muted">{t("documents.useThisForAWrongPhoto")}</p>
      </ConfirmDialog>
    </div>
  );
}
