import type { CSSProperties } from "react";

/** Bands of coral light at both sides, drawn with gradients only (no blur filter). x, top, h in %, w in px. */
const STREAKS = [
  { x: -2, w: 130, top: 18, h: 62, o: 0.6 },
  { x: 4, w: 64, top: 5, h: 74, o: 0.95 },
  { x: 9, w: 170, top: 26, h: 58, o: 0.5 },
  { x: 16, w: 78, top: 12, h: 60, o: 0.8 },
  { x: 22, w: 130, top: 38, h: 46, o: 0.4 },
  { x: 69, w: 150, top: 28, h: 54, o: 0.45 },
  { x: 77, w: 64, top: 13, h: 65, o: 0.9 },
  { x: 81, w: 110, top: 33, h: 50, o: 0.6 },
  { x: 87, w: 180, top: 22, h: 62, o: 0.48 },
  { x: 94, w: 72, top: 7, h: 73, o: 0.85 },
];

export function HeroBackground() {
  return (
    <div className="light-field" aria-hidden>
      {STREAKS.map((s, i) => (
        <span key={i} className="streak" style={{ left: `${s.x}%`, top: `${s.top}%`, height: `${s.h}%`, opacity: s.o, "--w": s.w, "--dur": `${11 + (i % 5)}s` } as CSSProperties} />
      ))}
    </div>
  );
}
