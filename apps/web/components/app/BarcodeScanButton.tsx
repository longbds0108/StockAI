"use client";

import { useI18n } from "@/lib/i18n/client";
import { Portal } from "@/components/ui/Portal";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ScanBarcode, X } from "lucide-react";

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (opts?: { formats?: string[] }) => Detector;

const noop = () => () => {};
const supported = () =>
  typeof window !== "undefined" && "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia;

/**
 * Fills a barcode input from the phone camera, using the browser's built-in BarcodeDetector.
 * Hidden where the browser has no detector (then the field is typed as before).
 */
export function BarcodeScanButton({ targetId }: { targetId: string }) {
  const { t } = useI18n();
  const canScan = useSyncExternalStore(noop, supported, () => false);
  const [open, setOpen] = useState(false);
  if (!canScan) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="icon-btn border border-line bg-white" aria-label={t("common.scanABarcodeWithTheCamera")}>
        <ScanBarcode size={18} />
      </button>
      {open && <Scanner targetId={targetId} onClose={() => setOpen(false)} />}
    </>
  );
}

function Scanner({ targetId, onClose }: { targetId: string; onClose: () => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const Ctor = (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
    const detector = new Ctor({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" } })
      .then(async (s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (!video.current) return;
        video.current.srcObject = s;
        await video.current.play();
        timer = setInterval(async () => {
          if (!video.current) return;
          const found = await detector.detect(video.current).catch(() => []);
          const raw = found[0]?.rawValue?.trim();
          if (!raw) return;
          const input = document.getElementById(targetId) as HTMLInputElement | null;
          if (input) {
            input.value = raw;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.focus();
          }
          onClose();
        }, 250);
      })
      .catch(() => setError("common.theCameraCouldNotBeOpened"));
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [targetId, onClose]);

  return (
    <Portal>
    <div className="fixed inset-0 z-[60] flex flex-col bg-ink" role="dialog" aria-modal="true" aria-label={t("common.scanBarcode")}>
      <div className="flex items-center justify-between px-4 py-3 text-white">
        <p className="text-[15px] font-[600]">{t("common.pointTheCameraAtTheBarcode")}</p>
        <button onClick={onClose} aria-label={t("common.closeCamera")} className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/10">
          <X size={22} />
        </button>
      </div>
      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        <div aria-hidden className="pointer-events-none absolute h-36 w-[78%] max-w-sm rounded-2xl border-2 border-white/90 shadow-[0_0_0_9999px_rgb(16_24_40/0.55)]" />
        {error && <p className="absolute inset-x-6 bottom-10 rounded-xl bg-white p-4 text-center text-[14px] text-ink">{t(error)}</p>}
      </div>
    </div>
    </Portal>
  );
}
