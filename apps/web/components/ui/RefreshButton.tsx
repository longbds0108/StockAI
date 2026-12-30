"use client";

import { useTransition } from "react";
import { useRouter } from "@/lib/client/router";
import { RefreshCw } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";

/** Reads the page again without losing what was typed elsewhere on it. */
export function RefreshButton({ label }: { label?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => start(() => router.refresh())}>
      <RefreshCw size={15} className={busy ? "animate-spin" : ""} />{label ?? t("common.checkAgain")}
    </button>
  );
}
