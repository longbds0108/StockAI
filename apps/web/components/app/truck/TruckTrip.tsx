"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/client";
import { Truck } from "./Truck";
import css from "./truck.module.css";

/** the truck is complete by then; it does not leave earlier */
const BUILD_MS = 620;
/** as long as the truck needs to leave (truck.module.css) */
const LEAVE_MS = 800;
const READ_MS = 2600;
const FADE_MS = 200;
const SLOW_MS = 8000;
/** the same request can work when it is sent once more */
const AGAIN = new Set(["NETWORK", "INTERNAL", "UPSTREAM_UNAVAILABLE", "SERVICE_UNAVAILABLE", "RATE_LIMITED", "IDEMPOTENCY_IN_PROGRESS"]);

type Text = { title: string; text?: string; /** an order, delivery note or invoice number that exists */ code?: string };
type Scene = Text & {
  step: "processing" | "success" | "error" | "cancelled";
  /** the page behind cannot be pressed: the server has not answered, or a question is open */
  holds: boolean;
  /** the button that was pressed; the truck grows out of it */
  from: DOMRect | null;
  retry?: () => void;
  slow?: boolean;
  closing?: boolean;
};
type Trip = {
  /** The request is on its way. Called again for the next request of the same job, it changes the words. */
  go: (now: Text) => void;
  /** The server has confirmed the work. */
  arrive: (done: Text) => void;
  /** The server refused, or did not answer. `retry` is offered only where sending again can help. */
  brake: (why: { code: string; title?: string; text: string; number?: string; retry?: () => void }) => void;
};
const nothing = () => {};
const Ctx = createContext<Trip>({ go: nothing, arrive: nothing, brake: nothing });

/** The truck that shows a goods job on its way. A form calls `go`, then `arrive` or `brake` with the server's answer. */
export const useTruck = () => useContext(Ctx);

/**
 * Lives in the shell, so the next page can open behind the truck while it drives off. What it shows follows the server's
 * answer only; the timers here decide how long an answer that is already known stays on the screen.
 */
export function TruckProvider({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [scene, setScene] = useState<Scene | null>(null);
  const started = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const pressed = useRef<{ button: Element; at: number } | null>(null);

  const later = useCallback((ms: number, work: () => void) => void timers.current.push(setTimeout(work, ms)), []);
  const clear = useCallback(() => timers.current.splice(0).forEach(clearTimeout), []);
  useEffect(() => clear, [clear]);

  // Enter in a field also clicks the form's button, so this is the button in every case
  useEffect(() => {
    const note = (e: MouseEvent) => {
      const button = (e.target as Element | null)?.closest?.("button");
      if (button) pressed.current = { button, at: performance.now() };
    };
    document.addEventListener("click", note, true);
    return () => document.removeEventListener("click", note, true);
  }, []);

  const close = useCallback(() => {
    clear();
    setScene((s) => s && { ...s, holds: false, closing: true });
    later(FADE_MS, () => setScene(null));
  }, [clear, later]);

  const trip = useMemo<Trip>(() => {
    const settle = (next: Partial<Scene> & { step: Scene["step"]; title: string }, stay: number | null) => {
      clear();
      const wait = Math.max(0, BUILD_MS - (performance.now() - started.current));
      // the answer is known: the page can be used at once, the truck finishes on its own
      setScene((s) => s && { ...s, holds: stay === null, slow: false });
      later(wait, () => setScene((s) => ({ from: null, holds: stay === null, ...s, retry: undefined, text: undefined, ...next, closing: false })));
      if (stay !== null) later(wait + stay, close);
    };
    return {
      go(now) {
        clear();
        const press = pressed.current;
        const from = press && performance.now() - press.at < 1000 ? press.button.getBoundingClientRect() : null;
        setScene((s) => {
          const there = s && !s.closing && s.step !== "success";
          if (!there) started.current = performance.now();
          return { ...now, code: now.code ?? (there ? s.code : undefined), step: "processing", holds: true, from: there ? s.from : from && from.width > 0 ? from : null };
        });
        later(SLOW_MS, () => setScene((s) => s && { ...s, slow: true }));
      },
      arrive: (done) => settle({ ...done, step: "success" }, LEAVE_MS + READ_MS),
      brake({ code, title, text, number, retry }) {
        if (code === "CANCELLED") return settle({ step: "cancelled", title: t("truck.cancelled") }, READ_MS);
        const again = retry && AGAIN.has(code) ? retry : undefined;
        settle({ step: "error", title: title ?? t("truck.stopped"), text, retry: again, ...(number ? { code: number } : {}) }, again ? null : READ_MS + LEAVE_MS);
      },
    };
  }, [clear, later, close, t]);

  // an answer goes away with the next thing the person does
  const passing = scene !== null && !scene.holds && !scene.closing && scene.step !== "processing";
  useEffect(() => {
    if (!passing) return;
    const on = () => close();
    const ready = setTimeout(() => {
      window.addEventListener("pointerdown", on);
      window.addEventListener("keydown", on);
    }, LEAVE_MS);
    return () => {
      clearTimeout(ready);
      window.removeEventListener("pointerdown", on);
      window.removeEventListener("keydown", on);
    };
  }, [passing, close]);

  return (
    <Ctx.Provider value={trip}>
      {children}
      <div role="status" aria-live="polite" className="app-ui ws">
        {scene && <Stage scene={scene} onClose={close} />}
      </div>
    </Ctx.Provider>
  );
}

/** Changes how fast everything that turns or runs goes, without a jump. */
function pace(root: HTMLElement, to: number, ms: number) {
  const runs = root.getAnimations({ subtree: true }).filter((a) => ((a.effect as KeyframeEffect).target as Element).hasAttribute("data-run"));
  const from = runs[0]?.playbackRate ?? 1;
  const start = performance.now();
  let frame = 0;
  const tick = (now: number) => {
    const p = Math.min(1, Math.max(0, now - start) / ms);
    for (const a of runs) a.updatePlaybackRate(from + (to - from) * p);
    if (p < 1) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

const PACE = { processing: [1, 200], success: [4, LEAVE_MS], error: [0, 600], cancelled: [0, 600] } as const;

function Stage({ scene, onClose }: { scene: Scene; onClose: () => void }) {
  const { t } = useI18n();
  const { step, from } = scene;
  const stage = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const [to, ms] = PACE[step];
    return pace(stage.current!, to, ms);
  }, [step]);

  // the pressed button becomes the truck's box
  useLayoutEffect(() => {
    const el = ghost.current;
    if (!el || !from || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const at = stage.current!.querySelector("[data-truck]")!.getBoundingClientRect();
    // the front of the box in the drawing (Truck.tsx)
    const to = { left: at.left + 1, top: at.top + 14, width: 197, height: 92 };
    Object.assign(el.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px` });
    const grow = el.animate(
      [
        { transform: `translate3d(${from.left - to.left}px, ${from.top - to.top}px, 0) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 1, easing: "cubic-bezier(0.3, 0.75, 0.25, 1)" },
        { transform: "none", opacity: 1, offset: 0.76 },
        { transform: "none", opacity: 0 },
      ],
      { duration: 480, fill: "both" },
    );
    return () => grow.cancel();
  }, [from]);

  return (
    <div className={css.overlay} data-holds={scene.holds || undefined} data-closing={scene.closing || undefined}>
      <div ref={stage} className={css.stage} data-step={step} data-from={from ? "" : undefined} data-testid="truck">
        <div className={css.view} aria-hidden>
          <div className={css.lines}>{[0, 1, 2, 3].map((i) => <span key={i} data-run />)}</div>
          <div className={css.road}><span data-run /></div>
          <div className={css.drive}><Truck code={scene.code} /></div>
        </div>
        {step === "success" ? (
          <div className={css.reveal}>
            <div className={css.done}>
              <svg className={css.check} viewBox="0 0 48 48" fill="none" aria-hidden>
                <circle cx="24" cy="24" r="24" fill="var(--color-success)" />
                <path d="m15 24.5 6.3 6.3L33.5 18.6" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
              </svg>
              <div className="min-w-0">
                <p className="text-[16px] font-[660] tracking-[-0.015em]">{scene.title}</p>
                {scene.text && <p className="mt-0.5 text-[13px] leading-snug text-muted">{scene.text}</p>}
                {scene.code && <p className="num mt-1.5 inline-block max-w-full truncate rounded-lg bg-success-bg px-2 py-0.5 text-[12.5px] text-success-ink">{scene.code}</p>}
              </div>
            </div>
          </div>
        ) : (
          <div className={css.words} key={step}>
            <p className={`text-[15px] font-[640] ${step === "error" ? "text-danger-ink" : ""}`}>{scene.title}</p>
            {step === "error" ? <p role="alert" className="mt-1 text-[13px] leading-snug text-body">{scene.text}</p> : scene.text && <p className="mt-1 text-[13px] text-muted">{scene.text}</p>}
            {step === "processing" && scene.slow && (
              <p className="mt-1 text-[13px] text-muted">{t("truck.slow")} <button type="button" className="font-[600] text-primary-deep underline" onClick={onClose}>{t("truck.hide")}</button></p>
            )}
            {scene.retry && (
              <div className="mt-3 flex justify-center gap-2">
                <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>{t("common.close")}</button>
                <button type="button" autoFocus className="btn btn-primary btn-sm" onClick={scene.retry}>{t("truck.retry")}</button>
              </div>
            )}
          </div>
        )}
      </div>
      {from && <span ref={ghost} className={css.ghost} aria-hidden />}
    </div>
  );
}
