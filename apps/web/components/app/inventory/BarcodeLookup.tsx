"use client";

import { useI18n } from "@/lib/i18n/client";
import { useEffect, useRef } from "react";
import { ScanBarcode } from "lucide-react";
import { BarcodeScanButton } from "@/components/app/BarcodeScanButton";

/** Find a product by barcode: typed + Enter, or scanned with the camera (submits on scan). */
export function BarcodeLookup({ defaultValue }: { defaultValue?: string }) {
  const { t } = useI18n();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const input = form.current?.querySelector<HTMLInputElement>("#inv-barcode");
    if (!input) return;
    // the camera scanner fills the field with a synthetic (untrusted) input event
    const onInput = (e: Event) => {
      if (!e.isTrusted && input.value.trim()) form.current?.requestSubmit();
    };
    input.addEventListener("input", onInput);
    return () => input.removeEventListener("input", onInput);
  }, []);

  return (
    <form ref={form} action="/app/inventory" className="flex items-center gap-2" role="search" aria-label={t("inventory.findByBarcode")}>
      <div className="relative w-full">
        <label htmlFor="inv-barcode" className="sr-only">{t("common.barcode")}</label>
        <ScanBarcode size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
        <input id="inv-barcode" name="barcode" inputMode="numeric" defaultValue={defaultValue} placeholder={t("common.barcode")} className="input pl-9" autoComplete="off" />
      </div>
      <BarcodeScanButton targetId="inv-barcode" />
    </form>
  );
}
