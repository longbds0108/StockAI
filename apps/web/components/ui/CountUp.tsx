"use client";

import { useLayoutEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n/client";

const MS = 700;

/**
 * A figure that counts up while its card appears for the first time. The exact text is in the page from the start and
 * is what stays at the end; a figure that can already be read is never taken back to zero.
 */
export function CountUp({ text }: { text: string }) {
  const at = useRef<HTMLSpanElement>(null);
  const point = useI18n().fmt.number(1.1).replace(/\d/g, "");
  useLayoutEffect(() => {
    const el = at.current!;
    const token = text.match(/\d(?:[\d.,\s]*\d)?/)?.[0];
    if (!token || !el.closest("[data-enter]") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let hidden = false;
    for (let x: Element | null = el; x && !hidden; x = x.parentElement) hidden = Number(getComputedStyle(x).opacity) < 0.35;
    if (!hidden) return;
    const digits = token.replace(/\D/g, "");
    const cut = token.lastIndexOf(point);
    // at least the digit before the decimal point stays: 0,05
    const least = cut < 0 ? 1 : token.length - cut;
    const show = (part: number) => {
      const now = Math.round(Number(digits) * part).toString().padStart(least, "0");
      let out = "";
      for (let i = token.length - 1, d = now.length - 1; i >= 0 && d >= 0; i--) out = (/\d/.test(token[i]!) ? now[d--]! : token[i]!) + out;
      el.textContent = text.replace(token, () => out);
    };
    const from = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, now - from) / MS);
      if (p === 1) el.textContent = text;
      else {
        show(1 - (1 - p) ** 3);
        frame = requestAnimationFrame(tick);
      }
    };
    show(0);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      el.textContent = text;
    };
  }, [text, point]);
  return <span ref={at}>{text}</span>;
}
