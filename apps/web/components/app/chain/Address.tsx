"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";

/** An address or transaction hash: always readable in full, with an explorer link only when it is on Arc Testnet. */
export function ChainRef({ value, explorerUrl, short }: { value: string; explorerUrl: string | null; short?: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the text can still be selected */
    }
  }
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      <code className="num min-w-0 break-all text-[12px] text-ink" title={value}>{short ? `${value.slice(0, 8)}…${value.slice(-6)}` : value}</code>
      <button type="button" className="icon-btn !h-7 !w-7 shrink-0" onClick={copy} aria-label={t("treasury.copy")}>{copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}</button>
      {explorerUrl && (
        <a className="icon-btn !h-7 !w-7 shrink-0" href={explorerUrl} target="_blank" rel="noopener noreferrer" aria-label={t("common.viewOnTheArcTestnetExplorer")}><ExternalLink size={14} /></a>
      )}
    </span>
  );
}
