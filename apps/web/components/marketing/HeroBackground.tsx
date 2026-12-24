import type { CSSProperties } from "react";

type Streak = {
  x: number; // left, % of width
  w: number; // width, px at desktop scale
  top: number; // % of field height
  h: number; // % of field height
  o: number; // opacity
  blur: number; // px
  soft?: boolean;
  dur?: number;
  delay?: number;
};

// Left side: denser and taller. Right side: wider bands sitting a little lower.
const STREAKS: Streak[] = [
  { x: 0.5, w: 72, top: 20, h: 60, o: 0.65, blur: 16, dur: 13 },
  { x: 5, w: 34, top: 7, h: 72, o: 0.92, blur: 9, dur: 11, delay: -3 },
  { x: 8.5, w: 112, top: 26, h: 58, o: 0.55, blur: 22, soft: true, dur: 15, delay: -6 },
  { x: 14.5, w: 46, top: 13, h: 58, o: 0.86, blur: 11, dur: 12, delay: -2 },
  { x: 19.2, w: 24, top: 30, h: 44, o: 0.72, blur: 9, dur: 10, delay: -5 },
  { x: 22.5, w: 82, top: 38, h: 46, o: 0.47, blur: 19, soft: true, dur: 14, delay: -8 },
  { x: 28, w: 30, top: 46, h: 32, o: 0.39, blur: 10, soft: true, dur: 12, delay: -4 },

  { x: 66, w: 40, top: 44, h: 36, o: 0.39, blur: 12, soft: true, dur: 13, delay: -7 },
  { x: 70.5, w: 92, top: 26, h: 54, o: 0.57, blur: 20, soft: true, dur: 15, delay: -1 },
  { x: 77.5, w: 30, top: 14, h: 64, o: 0.91, blur: 9, dur: 11, delay: -6 },
  { x: 81.5, w: 64, top: 33, h: 50, o: 0.7, blur: 16, dur: 13, delay: -3 },
  { x: 87.5, w: 122, top: 22, h: 62, o: 0.52, blur: 23, soft: true, dur: 16, delay: -9 },
  { x: 93.5, w: 38, top: 8, h: 72, o: 0.83, blur: 10, dur: 12, delay: -2 },
  { x: 97, w: 62, top: 36, h: 48, o: 0.65, blur: 14, dur: 14, delay: -5 },
];

export function HeroBackground({ className = "" }: { className?: string }) {
  return (
    <div className={`light-field ${className}`} aria-hidden>
      <div className="light-field__wash" />
      {STREAKS.map((s, i) => (
        <span
          key={i}
          className={`streak${s.soft ? " streak--soft" : ""}`}
          style={
            {
              "--x": `${s.x}%`,
              "--w": s.w,
              "--top": `${s.top}%`,
              "--h": `${s.h}%`,
              "--o": s.o,
              "--blur": `${s.blur}px`,
              "--dur": `${s.dur ?? 12}s`,
              "--delay": `${s.delay ?? 0}s`,
            } as CSSProperties
          }
        />
      ))}
      <div className="light-field__floor" />
    </div>
  );
}
