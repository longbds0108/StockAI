"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Check } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { type Dissolve, startDissolve } from "./dissolve";
import { previewOf } from "./preview";
import styles from "./upload.module.css";

export type UploadState = "sending" | "saved" | "failed";
type Props = {
  file: File;
  state: UploadState;
  /** the part of the file that has really been sent, 0 to 1 */
  sent: RefObject<number>;
  /** the server has confirmed and the last pixel has landed */
  onSettled: () => void;
  /** the drop area, as it was a moment ago */
  leaving: ReactNode;
};

/** The picture of one upload: thumbnail, bar and figures. Mounted anew for every try. */
export function UploadStage({ file, state, sent, onSettled, leaving }: Props) {
  const { t, fmt } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const percent = useRef<HTMLSpanElement>(null);
  const size = useRef<HTMLSpanElement>(null);
  const [picture, setPicture] = useState<Dissolve | null>(null);
  const [full, setFull] = useState(false);
  const [settled, setSettled] = useState(false);

  // the figures change with every frame: written straight into the page, without a render
  const write = useRef((part: number) => void part);
  useEffect(() => {
    const bytes = (n: number) => (file.size < 1024 * 1024 ? `${fmt.num(n / 1024, 0)} KB` : `${fmt.num(n / 1024 / 1024)} MB`);
    write.current = (part) => {
      const whole = Math.floor(part * 100);
      const text = `${whole}%`;
      if (percent.current && percent.current.textContent !== text) {
        percent.current.textContent = text;
        bar.current?.setAttribute("aria-valuenow", String(whole));
      }
      if (size.current) size.current.textContent = t("documents.upload.sent", { sent: bytes(part * file.size), total: bytes(file.size) });
      if (part >= 1) setFull(true);
    };
  }, [file, fmt, t]);

  const end = useRef(onSettled);
  useEffect(() => {
    end.current = onSettled;
  });
  useEffect(() => {
    let running: Dissolve | null = null;
    let left = false;
    void previewOf(file).then((preview) => {
      if (left || !canvas.current) return;
      const css = getComputedStyle(document.body);
      running = startDissolve(canvas.current, preview, {
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
        colours: ["--color-primary", "--color-primary-soft", "--color-success", "--color-glow"].map((x) => css.getPropertyValue(x).trim()),
        sent: () => sent.current,
        onShown: (part) => write.current(part),
        onSettled: () => {
          setSettled(true);
          end.current();
        },
      });
      setPicture(running);
    });
    return () => {
      left = true;
      running?.destroy();
    };
  }, [file, sent]);

  useEffect(() => {
    if (state === "saved") picture?.confirm();
    if (state === "failed") picture?.fail();
  }, [state, picture]);

  const text = settled ? t("documents.upload.saved") : full ? t("documents.upload.checking") : t("documents.uploading");
  return (
    <>
      <div className={styles.stage}>
        <canvas ref={canvas} className={styles.canvas} aria-hidden />
        <div className={styles.leaving} aria-hidden inert>
          {leaving}
        </div>
        {settled && (
          <div className={styles.done} aria-hidden data-testid="upload-check">
            <span className={styles.check}>
              <Check size={38} strokeWidth={2.6} />
            </span>
          </div>
        )}
      </div>
      <div className="mt-4 flex min-h-[62px] items-start sm:min-h-0 justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-[600] text-ink">{file.name}</p>
          {state !== "failed" && (
            <p role="status" className={`mt-0.5 text-[13px] ${settled ? "text-success-ink" : "text-muted"}`}>
              {text}
            </p>
          )}
        </div>
        {state !== "failed" && (
          <div className="shrink-0 text-right">
            <div ref={bar} role="progressbar" aria-label={t("documents.upload.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} className="num text-[20px] leading-none">
              <span ref={percent}>0%</span>
            </div>
            <span ref={size} className="mt-1.5 block text-[12px] tabular-nums text-muted" />
          </div>
        )}
      </div>
    </>
  );
}
