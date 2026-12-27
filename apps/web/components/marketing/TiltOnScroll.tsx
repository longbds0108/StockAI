"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Leans its content back and flattens it as the page scrolls. Sets --p (0 to 1); CSS does the rest. */
export function TiltOnScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      const p = (vh - el.getBoundingClientRect().top) / (vh - Math.min(140, vh * 0.15));
      el.style.setProperty("--p", Math.max(0, Math.min(1, p)).toFixed(3));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div ref={ref} className="tilt-stage">
      <div className="tilt-target">{children}</div>
    </div>
  );
}
