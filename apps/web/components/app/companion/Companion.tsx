"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { EyeOff, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/core";
import { CompanionContext } from "./context";
import { isCovering } from "./dodge";
import { Mascot } from "./Mascot";
import { AWAKE, nextMood, type CompanionEvent } from "./moods";
import { BALL, path as pathOf, type Place } from "./motion";
import { saveCompanionSetting, useCompanionSetting } from "./setting";
import { questionsFor } from "./suggestions";
import styles from "./companion.module.css";

const AssistantChat = dynamic(() => import("../assistant/AssistantChat").then((m) => m.AssistantChat), { ssr: false });

const HOME = "/app/dashboard";
/** the assistant's own page: the chat there takes the place of the panel */
const CHAT_PAGE = "/app/agent";
const GREETED_KEY = "stockai.companion.greeted";
/** the part of the ball that stays in sight: when it steps aside by itself, and when it was folded away. Both eyes always show. */
const PEEK = { aside: 0.8, folded: 0.64 };
const ENTER_MS = 640;
const HOLD_MS = 2100;
const DOCK_MS = 900;

type Props = { store: { id: string; name: string }; /** null: no key on this server */ mode: "deepseek" | "mock" | null; children: React.ReactNode };
/** the key, not the words: they follow the language when it is changed */
type Say = { text: MessageKey; at: "centre" | "corner"; ms: number };

const media = (query: string) => (tell: () => void) => {
  const m = matchMedia(query);
  m.addEventListener("change", tell);
  return () => m.removeEventListener("change", tell);
};
const SHEET = "(max-width: 639px)";
const onSheet = media(SHEET);
const greeting = (): MessageKey => {
  const hour = new Date().getHours();
  return hour < 12 ? "companion.greetMorning" : hour < 18 ? "companion.greetAfternoon" : "companion.greetEvening";
};
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Shared by all pages of the app: it stays mounted while the pages change. `children` keep their identity, so they do not render again with it. */
export function CompanionProvider(props: Props) {
  const [state, dispatch] = useReducer(nextMood, AWAKE);
  const heard = useRef<(e: CompanionEvent) => void>(() => {});
  const tell = useCallback((e: CompanionEvent) => {
    dispatch(e);
    heard.current(e);
  }, []);
  const listen = useCallback((to: (e: CompanionEvent) => void) => {
    heard.current = to;
    return () => {
      heard.current = () => {};
    };
  }, []);
  const setting = useCompanionSetting();

  useEffect(() => {
    if (state.ms === null) return;
    const timer = setTimeout(() => dispatch({ type: "rest" }), state.ms);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <CompanionContext.Provider value={tell}>
      {props.children}
      {setting && setting !== "hidden" && <Companion {...props} folded={setting === "edge"} mood={state.mood} tell={tell} listen={listen} />}
    </CompanionContext.Provider>
  );
}

type InnerProps = Props & { folded: boolean; mood: ReturnType<typeof nextMood>["mood"]; tell: (e: CompanionEvent) => void; listen: (to: (e: CompanionEvent) => void) => () => void };

function Companion({ store, mode, folded, mood, tell, listen }: InnerProps) {
  const { t, language } = useI18n();
  const toast = useToast();
  const path = usePathname();
  const sheet = useSyncExternalStore(onSheet, () => matchMedia(SHEET).matches, () => false);

  const anchor = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLSpanElement>(null);

  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false); // the panel is built at the first opening and then keeps the conversation
  const [intro, setIntro] = useState<"waiting" | "centre" | "done">("waiting");
  const [covering, setCovering] = useState(false);
  const [reach, setReach] = useState(false); // pointer or keyboard is on it
  const [say, setSay] = useState<Say | null>(null);
  const [label, setLabel] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 }); // of the bubble in the middle of the page

  // on a phone the panel covers the page, so another page closes it; the assistant's own page has the chat itself
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    if (sheet || path === CHAT_PAGE) setOpen(false);
  }

  const aside = !open && !reach && (folded || covering);
  const now = useRef({ open, path, intro });
  useLayoutEffect(() => {
    now.current = { open, path, intro };
  });

  // ---------- places ----------
  /** the corner of the window it belongs to; its size there comes from the style sheet */
  const corner = useCallback((): Place => {
    const a = anchor.current!;
    const size = parseFloat(getComputedStyle(a).getPropertyValue("--ball"));
    return { x: a.offsetLeft + BALL - size / 2, y: a.offsetTop + BALL - size / 2, scale: size / BALL };
  }, []);
  const placeFor = useCallback(
    (where: "corner" | "aside" | "panel" | "centre"): Place => {
      const c = corner();
      if (where === "aside") return { ...c, x: window.innerWidth + c.scale * BALL * (0.5 - PEEK[folded ? "folded" : "aside"]) };
      if (where === "panel" && panel.current && slot.current) {
        // layout values: the panel may still be sliding in
        const s = slot.current;
        return { x: panel.current.offsetLeft + s.offsetLeft + s.offsetWidth / 2, y: panel.current.offsetTop + s.offsetTop + s.offsetHeight / 2, scale: 0.55 };
      }
      if (where === "centre") {
        const main = document.getElementById("main")!.getBoundingClientRect();
        return { x: main.left + main.width / 2, y: (Math.max(0, main.top) + window.innerHeight) / 2, scale: 1 };
      }
      return c;
    },
    [corner, folded],
  );
  const css = useCallback((p: Place) => {
    const a = anchor.current!;
    const half = (BALL / 2) * p.scale;
    return `translate(${p.x + half - a.offsetLeft - BALL}px, ${p.y + half - a.offsetTop - BALL}px) scale(${p.scale})`;
  }, []);
  const at = useRef<Place | null>(null);
  /** goes there from wherever it is at this moment, also in the middle of another movement */
  const go = useCallback(
    (to: Place, how: "spring" | "curve" | "jump", ms = 0) => {
      const el = body.current!;
      const m = new DOMMatrix(getComputedStyle(el).transform);
      const a = anchor.current!;
      const from: Place = { x: a.offsetLeft + BALL + m.e - (BALL / 2) * m.a, y: a.offsetTop + BALL + m.f - (BALL / 2) * m.a, scale: m.a };
      el.getAnimations().forEach((x) => x.cancel());
      el.style.transform = css(to);
      at.current = to;
      if (how !== "jump" && !reduced()) el.animate({ transform: pathOf(from, to, how, ms).map(css) }, { duration: ms, easing: "linear" });
    },
    [css],
  );

  // ---------- arrival: once in a session, on the overview ----------
  const [first] = useState(path);
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const stop = new AbortController();
    const wait = (ms: number, then: () => void) => timers.push(setTimeout(then, ms));
    wait(0, () => {
      const el = body.current!;
      el.style.visibility = "visible";
      const greeted = sessionStorage.getItem(GREETED_KEY) === "yes";
      if (first !== HOME || greeted || reduced() || document.hidden) {
        go(corner(), "jump");
        el.animate({ opacity: [0, 1] }, 240);
        return setIntro("done");
      }
      sessionStorage.setItem(GREETED_KEY, "yes");
      const middle = placeFor("centre");
      go({ ...middle, scale: 0 }, "jump");
      go(middle, "spring", ENTER_MS);
      el.animate({ opacity: [0, 1] }, 260);
      setIntro("centre");
      const c = corner();
      setOffset({ x: middle.x - c.x + (BALL / 2) * (1 - c.scale), y: middle.y - c.y + (BALL / 2) * (1 - c.scale) });

      const leave = () => {
        stop.abort();
        timers.forEach(clearTimeout);
        setSay(null);
        setIntro("done");
        if (now.current.open) return;
        go(corner(), "curve", DOCK_MS);
        setLabel(true);
        wait(DOCK_MS + 3500, () => setLabel(false));
      };
      wait(ENTER_MS - 160, () => {
        tell({ type: "greet" });
        setSay({ text: greeting(), at: "centre", ms: HOLD_MS });
      });
      wait(ENTER_MS + HOLD_MS, leave);
      // whoever starts to work does not have to wait for it
      const work = (e: Event) => {
        // "resize" comes from the window, which is no node
        if (!(e.target instanceof Node && button.current?.contains(e.target))) leave();
      };
      for (const kind of ["pointerdown", "wheel", "keydown", "touchmove", "resize"]) window.addEventListener(kind, work, { signal: stop.signal, passive: true });
    });
    return () => {
      timers.forEach(clearTimeout);
      stop.abort();
    };
  }, [first, go, corner, placeFor, tell]);

  // ---------- corner, edge or head of the panel ----------
  const settled = useRef(false);
  useEffect(() => {
    if (intro !== "done") return;
    // the arrival has just sent it to the corner
    if (!settled.current) {
      settled.current = true;
      if (!open && !aside) return;
    }
    if (open) go(placeFor("panel"), "curve", 520);
    else if (at.current && Math.abs(at.current.y - corner().y) > 4) go(placeFor(aside ? "aside" : "corner"), "curve", 560);
    else go(placeFor(aside ? "aside" : "corner"), "spring", 420);
  }, [intro, open, aside, sheet, go, placeFor, corner]);

  // steps aside when it lies on a button or on text
  useEffect(() => {
    if (intro !== "done" || open) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const c = corner();
      const size = c.scale * BALL;
      setCovering(isCovering({ left: c.x - size / 2, top: c.y - size / 2, size }, anchor.current!));
    };
    const soon = (ms: number) => () => {
      clearTimeout(timer);
      timer = setTimeout(look, ms);
    };
    const afterScroll = soon(140);
    const afterClick = soon(450);
    soon(500)();
    const late = setTimeout(look, 1800); // content that came later
    window.addEventListener("scroll", afterScroll, { passive: true, capture: true });
    window.addEventListener("click", afterClick, { passive: true });
    window.addEventListener("resize", afterScroll);
    return () => {
      clearTimeout(timer);
      clearTimeout(late);
      window.removeEventListener("scroll", afterScroll, { capture: true });
      window.removeEventListener("click", afterClick);
      window.removeEventListener("resize", afterScroll);
    };
  }, [intro, open, path, corner]);

  useEffect(() => {
    if (intro !== "done") return;
    const onResize = () => go(placeFor(now.current.open ? "panel" : aside ? "aside" : "corner"), "jump");
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [intro, aside, go, placeFor]);

  // ---------- it notices people ----------
  useEffect(() => tell({ type: "wake" }), [path, tell]);
  useEffect(() => {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let frame = 0;
    let looking = false;
    let woken = 0;
    const onMove = (e: PointerEvent) => {
      if (frame || e.pointerType !== "mouse") return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const p = at.current;
        const el = body.current;
        if (!p || !el) return;
        const dx = e.clientX - p.x;
        const dy = e.clientY - p.y;
        const far = Math.hypot(dx, dy);
        if (far > 340) {
          if (looking) el.style.setProperty("--look-x", "0px");
          if (looking) el.style.setProperty("--look-y", "0px");
          looking = false;
          return;
        }
        looking = true;
        const k = Math.min(1, far / 60) / (far || 1);
        el.style.setProperty("--look-x", `${(dx * k * 7).toFixed(1)}px`);
        el.style.setProperty("--look-y", `${(dy * k * 6).toFixed(1)}px`);
        if (e.timeStamp - woken > 3000) {
          woken = e.timeStamp;
          tell({ type: "wake" });
        }
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, [tell]);

  // ---------- words ----------
  useEffect(() => {
    if (!say) return;
    const timer = setTimeout(() => setSay(null), say.ms);
    return () => clearTimeout(timer);
  }, [say]);
  useEffect(
    () =>
      listen((e) => {
        if (now.current.open || now.current.path === CHAT_PAGE) return;
        if (e.type === "answer") setSay({ text: "companion.answerReady", at: "corner", ms: 6000 });
        if (e.type === "fail") setSay({ text: "companion.answerFailed", at: "corner", ms: 6000 });
      }),
    [listen],
  );

  // ---------- the panel ----------
  const close = useCallback(() => {
    setOpen(false);
    setReach(false);
    button.current?.focus({ preventScroll: true });
  }, []);
  function press() {
    tell({ type: "wake" });
    setSay(null);
    setLabel(false);
    if (path === CHAT_PAGE) return document.querySelector<HTMLElement>("#main section input, #main section button")?.focus();
    if (open) return close();
    setIntro("done");
    setUsed(true);
    setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // a dialog above it is closed first
      if (e.key === "Escape" && !document.querySelector("[aria-modal=true]:not([data-companion])")) close();
    };
    document.addEventListener("keydown", onKey);
    // no keyboard over half of a phone before anybody wants to type
    const timer = setTimeout(() => {
      const field = matchMedia("(pointer: fine)").matches ? panel.current?.querySelector<HTMLElement>("section input, section button") : null;
      (field ?? panel.current)?.focus({ preventScroll: true });
    }, 60);
    return () => {
      document.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [open, close]);
  useEffect(() => {
    if (!open || !sheet) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, [open, sheet]);

  const examples = useMemo(() => questionsFor(path), [path]);
  const status = !mode ? t("companion.off") : mood === "thinking" ? t("assistant.lookingAtTheData") : mode === "mock" ? t("companion.sample") : t("companion.ready");
  const showLabel = intro === "done" && !open && !say && !folded && (label || reach) && !(covering && !reach);

  return (
    <>
      {open && sheet && <div className="fade-in fixed inset-0 z-[43] bg-ink/30" onClick={close} aria-hidden />}
      {used && (
        <div
          ref={panel}
          id="companion-panel"
          role="dialog"
          aria-modal={sheet || undefined}
          aria-label={t("common.aiAssistant")}
          tabIndex={-1}
          inert={!open}
          data-open={open || undefined}
          data-companion
          className={styles.panel}
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-line-soft py-2.5 pl-4 pr-3">
            {/* the companion itself comes to sit here */}
            <span ref={slot} className={styles.slot} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[16px] font-[640] tracking-[-0.02em]">{t("common.aiAssistant")}</h2>
              <p className="flex items-center gap-1.5 truncate text-[12.5px] text-muted" role="status">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${!mode ? "bg-subtle" : mood === "thinking" ? "bg-primary" : mode === "mock" ? "bg-warning" : "bg-success"}`} aria-hidden />
                {status}
              </p>
            </div>
            <div className="flex shrink-0">
              <button
                type="button"
                className="icon-btn"
                aria-label={folded ? t("companion.unfold") : t("companion.fold")}
                title={folded ? t("companion.unfold") : t("companion.fold")}
                onClick={() => {
                  saveCompanionSetting(folded ? "corner" : "edge");
                  close();
                }}
              >
                {folded ? <PanelRightOpen size={18} /> : <PanelRightClose size={18} />}
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={t("companion.hide")}
                title={t("companion.hide")}
                onClick={() => {
                  saveCompanionSetting("hidden");
                  toast(t("companion.hiddenToast"));
                }}
              >
                <EyeOff size={18} />
              </button>
              <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={close}>
                <X size={18} />
              </button>
            </div>
          </div>
          {mode ? (
            // a new store starts a new chat, and so does another language: old answers cannot be translated
            <AssistantChat key={`${store.id} ${language}`} storeId={store.id} isMock={mode === "mock"} panel examples={examples} />
          ) : (
            <div className="p-5 text-[14px] text-muted">
              <p className="font-[600] text-ink">{t("assistant.theAiAssistantIsNotTurned")}</p>
              <p className="mt-1">{t("assistant.thisServerHasNoDeepseekKey")}</p>
            </div>
          )}
        </div>
      )}
      <div ref={anchor} className={styles.anchor} data-testid="companion" data-spot={intro !== "done" ? intro : open ? "panel" : aside ? "aside" : "corner"}>
        <span className={styles.label} data-shown={showLabel || undefined} aria-hidden>
          {t("companion.ask")}
        </span>
        {say && (
          <div className={styles.speech} data-at={say.at} style={say.at === "centre" ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined}>
            <p className={styles.bubble} role={say.at === "corner" ? "status" : undefined}>{t(say.text, { store: store.name })}</p>
          </div>
        )}
        <div ref={body} className={styles.body} style={{ visibility: "hidden" }}>
          <button
            ref={button}
            type="button"
            className={styles.button}
            aria-label={open ? t("companion.close") : t("companion.ask")}
            aria-expanded={open}
            aria-controls={used ? "companion-panel" : undefined}
            onClick={press}
            onPointerEnter={(e) => e.pointerType === "mouse" && setReach(true)}
            onPointerLeave={() => setReach(false)}
            onFocus={(e) => e.currentTarget.matches(":focus-visible") && setReach(true)}
            onBlur={() => setReach(false)}
          >
            <Mascot mood={mood} still={aside && mood !== "thinking"} />
          </button>
        </div>
      </div>
    </>
  );
}
