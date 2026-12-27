"use client";

import { useEffect, useRef, useState } from "react";
import type { Mood } from "./moods";
import styles from "./companion.module.css";

/** The right eye around its own middle; the left one is its mirror image. At rest the eyes are the bars of the StockAI logo. */
const EYE: Record<"open" | "happy" | "closed" | "sorry", { d: string; width: number }> = {
  open: { d: "M0-6.5V6.5", width: 8.5 },
  happy: { d: "M-7 3.5Q0-8.5 7 3.5", width: 5.4 },
  closed: { d: "M-6 0Q0 5 6 0", width: 4.4 },
  sorry: { d: "M-2.6-3.6Q1.6-1.6 2.6 4", width: 7 },
};
const FACE: Record<Mood, keyof typeof EYE> = { idle: "open", greeting: "happy", thinking: "open", speaking: "open", success: "happy", error: "sorry", sleeping: "closed" };

/** The StockAI companion: a glossy ball in the brand colours, drawn with CSS and one small SVG. */
export function Mascot({ mood, still = false }: { mood: Mood; still?: boolean }) {
  const [face, setFace] = useState(FACE[mood]);
  const lids = useRef<SVGGElement>(null);
  const wanted = FACE[mood];

  // a new expression appears behind closed eyes, as in a blink
  useEffect(() => {
    if (wanted === face) return;
    const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!quiet) lids.current?.animate({ transform: ["scaleY(1)", "scaleY(0.08)", "scaleY(1)"] }, { duration: 240, easing: "ease-in-out" });
    const timer = setTimeout(() => setFace(wanted), quiet ? 0 : 115);
    return () => clearTimeout(timer);
  }, [wanted, face]);

  // blinks at uneven times, sometimes twice
  useEffect(() => {
    if (face !== "open" || still || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setTimeout>;
    const later = () => {
      timer = setTimeout(() => {
        lids.current?.animate({ transform: ["scaleY(1)", "scaleY(0.08)", "scaleY(1)"] }, { duration: 170, easing: "ease-in-out", iterations: Math.random() < 0.2 ? 2 : 1 });
        later();
      }, 2400 + Math.random() * 3600);
    };
    later();
    return () => clearTimeout(timer);
  }, [face, still]);

  const { d, width } = EYE[face];
  return (
    <span className={styles.mascot} data-mood={mood} data-still={still || undefined} aria-hidden>
      <span className={styles.glow} />
      <span className={styles.shadow} />
      {mood === "success" && (
        <span className={styles.joy}>
          {Array.from({ length: 8 }, (_, i) => (
            <i key={i} style={{ rotate: `${i * 45 + 12}deg` }} />
          ))}
        </span>
      )}
      <span className={styles.float}>
        <span className={styles.ball}>
          <span className={styles.shine} />
          <svg viewBox="-40 -40 80 80" className={styles.face} fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
            <g ref={lids} className={styles.lids}>
              {[-1, 1].map((side) => (
                <g key={side} transform={`translate(${side * 11.5} 2) scale(${side} 1)`}>
                  <path d={d} strokeWidth={width} className={side < 0 ? styles.left : styles.right} />
                </g>
              ))}
            </g>
          </svg>
        </span>
      </span>
    </span>
  );
}
