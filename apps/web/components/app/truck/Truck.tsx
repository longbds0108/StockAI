import { useId } from "react";
import { Logo } from "@/components/marketing/Logo";
import css from "./truck.module.css";

/** Where the three wheels stand, from the back of the truck. */
const WHEELS = [30, 74, 224];

/** The StockAI truck, seen from the side with a little of its roof. Drawn here; it only moves through its stylesheet. */
export function Truck({ code }: { /** a real number from the system; nothing is written when there is none */ code?: string }) {
  // more than one truck can be in the page, and a hidden one must not own the colours of the others
  const id = useId();
  return (
    <div className={css.truck} data-truck>
      <span className={css.shadow} />
      <div className={css.body} data-run>
        <svg className={css.cab} viewBox="0 0 292 140" fill="none">
          <defs>
            <linearGradient id={`${id}-cab`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--color-primary-soft)" />
              <stop offset="0.3" stopColor="var(--color-primary)" />
              <stop offset="1" stopColor="var(--color-primary-deep)" />
            </linearGradient>
            <linearGradient id={`${id}-roof`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="var(--color-glow)" />
              <stop offset="1" stopColor="var(--color-primary)" />
            </linearGradient>
            <linearGradient id={`${id}-glass`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#fff" />
              <stop offset="0.45" stopColor="var(--color-glow)" />
              <stop offset="1" stopColor="#5b6b86" />
            </linearGradient>
            <linearGradient id={`${id}-beam`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="var(--color-glow)" stopOpacity="0.75" />
              <stop offset="1" stopColor="var(--color-glow)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M286 86 340 76v34l-54-14Z" fill={`url(#${id}-beam)`} />
          <path d="M213 43q1-15 15-16 13-1 24 15Z" fill={`url(#${id}-roof)`} />
          <path d="M209 114V49q0-8 8-8h29q7 0 11 6l14 24 10 4q8 3 8 11v22q0 6-6 6Z" fill={`url(#${id}-cab)`} />
          <path d="M213 48q1-4 6-4h26q5 0 8 4" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.5" strokeLinecap="round" />
          {/* door with its window, then the windscreen */}
          <path d="M216 108V55q0-4 4-4h20v57" stroke="#7a2410" strokeOpacity="0.45" strokeWidth="1.2" />
          <path d="M220 73V58q0-3 3-3h13v18Z" fill={`url(#${id}-glass)`} />
          <path d="M243 73V51h3q3 0 5 3l11 19Z" fill={`url(#${id}-glass)`} />
          <rect x="221" y="81" width="9" height="2.6" rx="1.3" fill="#7a2410" fillOpacity="0.6" />
          <path d="M255 71h6" stroke="var(--color-ink)" strokeWidth="2" strokeLinecap="round" />
          <rect x="259" y="58" width="6" height="15" rx="3" fill="var(--color-ink)" />
          <rect x="281" y="84" width="8" height="10" rx="3" fill="#fff" stroke="var(--color-glow)" strokeWidth="1.5" />
          <rect x="271" y="107" width="20" height="8" rx="3" fill="#344054" />
          <path d="M221 114a22.2 22.2 0 0 1 44 0Z" fill="#2b1a16" fillOpacity="0.55" />
        </svg>
        <div className={css.box}>
          <svg viewBox="0 0 292 140" fill="none">
            <defs>
              <linearGradient id={`${id}-box`} x1="0" y1="0" x2="0.25" y2="1">
                <stop offset="0" stopColor="#fff" />
                <stop offset="0.55" stopColor="var(--color-blush)" />
                <stop offset="1" stopColor="var(--color-glow)" />
              </linearGradient>
            </defs>
            <rect x="6" y="102" width="272" height="12" rx="4" fill="#344054" />
            <path d="M7 18 17 7q2-2 5-2h178q5 0 4 3l-7 10Z" fill="#fff" stroke="var(--color-glow)" strokeOpacity="0.8" />
            <path d="M196 18 205 7v88l-9 9Z" fill="var(--color-primary-soft)" />
            <rect x="1" y="14" width="197" height="92" rx="11" fill={`url(#${id}-box)`} stroke="var(--color-primary-soft)" strokeOpacity="0.55" />
            <path d="M12 16.5h174" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            <path d="M1 95h197v0q0 11-11 11H12Q1 106 1 95Z" fill="var(--color-primary-deep)" />
          </svg>
          <div className={css.label}>
            <Logo size="sm" />
            {code && <span className={css.code}>{code}</span>}
          </div>
          <span className={css.strip}><span data-run /></span>
        </div>
      </div>
      {WHEELS.map((x) => (
        <span key={x} className={css.wheel} style={{ left: x }}>
          <svg data-run viewBox="0 0 40 40" fill="none">
            <circle cx="20" cy="20" r="19" fill="#1d2939" />
            <circle cx="20" cy="20" r="15.5" stroke="#475467" strokeWidth="1.2" strokeDasharray="5 3.1" />
            <circle cx="20" cy="20" r="11" fill="#e4e7ec" />
            <path d="M20 10.5v19M11.8 15.2l16.4 9.6M11.8 24.8l16.4-9.6" stroke="#98a2b3" strokeWidth="2.6" strokeLinecap="round" />
            <circle cx="20" cy="20" r="4.2" fill="var(--color-primary)" />
          </svg>
        </span>
      ))}
    </div>
  );
}
