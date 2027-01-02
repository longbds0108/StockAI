"use client";

import Link from "next/link";
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import { ArrowRight, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { Form, useReady } from "@/components/ui/Form";
import { useI18n } from "@/lib/i18n/client";
import styles from "./otp.module.css";

export type VerifyResult = "ok" | "wrong" | "too_many" | "expired";
export type ResendResult = { sent: true; resendInS: number; expiresInS: number } | { sent: false };

type Phase = "typing" | "verifying" | "merging" | "done" | "refused";
type Note = { key: string; tone: "alert" | "status" } | null;

const LENGTH = 6;
/** Where each box goes in the hexagon: left to right in the row is left to right in the hexagon, so no two cross. */
const HEXAGON = [180, 240, 120, 300, 60, 0].map((deg) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)] as const);
const PROBLEM: Record<Exclude<VerifyResult, "ok"> | "unreachable", string> = {
  wrong: "otp.wrong", expired: "otp.expired", too_many: "otp.tooMany", unreachable: "otp.unreachable",
};

const digitsOf = (s: string) => s.replace(/\D/g, "");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Brings the turning hexagon to rest from wherever it is: upright for the row, or at the next quarter turn to merge. */
function settle(orbit: HTMLElement | null, into: "row" | "middle") {
  if (!orbit || still()) return;
  const m = new DOMMatrixReadOnly(getComputedStyle(orbit).transform);
  const now = (Math.atan2(m.b, m.a) * 180) / Math.PI;
  const end = into === "row" ? 0 : Math.ceil((now + 45) / 90) * 90;
  orbit.animate([{ transform: `rotate(${now}deg)` }, { transform: `rotate(${end}deg)` }], { duration: 540, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
}

/**
 * Takes the six-digit sign-in code. The motion follows the server's answer and never runs ahead of it: the boxes turn
 * while the answer is awaited, and only an "ok" lets them merge into a tick. One real input lies over the boxes, so
 * paste, one-time-code autofill, the keyboard and screen readers work as in any other field.
 */
export function OtpCard({
  email, emailed, resendInS, expiresInS, verify, resend, proceed, children,
}: {
  email: string;
  /** false in local development without an email service: then nothing claims that a message was sent */
  emailed: boolean;
  resendInS: number;
  expiresInS: number | null;
  verify: (code: string) => Promise<VerifyResult>;
  resend: () => Promise<ResendResult>;
  /** leaves this page once signed in */
  proceed: () => Promise<void>;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [at, setAt] = useState(0);
  const [focused, setFocused] = useState(false);
  const ready = useReady();
  const [phase, setPhase] = useState<Phase>("typing");
  const [note, setNote] = useState<Note>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(resendInS);
  const input = useRef<HTMLInputElement>(null);
  const orbit = useRef<HTMLDivElement>(null);
  const leave = useRef<HTMLFormElement>(null);
  /** one request at a time, also between two renders */
  const busy = useRef(false);
  const deadline = useRef({ resend: 0, expiry: Infinity });

  function startClocks(resendIn: number, expiresIn: number | null) {
    const now = performance.now();
    deadline.current = { resend: now + resendIn * 1000, expiry: expiresIn === null ? Infinity : now + expiresIn * 1000 };
    setWait(resendIn);
  }
  useEffect(() => {
    const now = performance.now();
    deadline.current = { resend: now + resendInS * 1000, expiry: expiresInS === null ? Infinity : now + expiresInS * 1000 };
    const tick = setInterval(() => setWait(Math.max(0, Math.ceil((deadline.current.resend - performance.now()) / 1000))), 500);
    return () => clearInterval(tick);
    // the values of the first render only: later ones come from resendCode, not from a refresh of the page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // until then Form keeps the field disabled, and a disabled field takes no focus
    if (!ready) return;
    // typed or filled in by the browser before this page was ready
    const early = digitsOf(input.current?.value ?? "").slice(0, LENGTH);
    if (early) change(early, early.length);
    else input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /** Puts the cursor on a box. A filled box is selected, so that the next digit replaces it. */
  function select(index: number, length = code.length) {
    const i = Math.max(0, Math.min(index, length, LENGTH - 1));
    setAt(i);
    mark(i, length);
  }
  const mark = (i: number, length: number) => {
    // some browsers move the focus here with the selection, so only while the field has it
    if (document.activeElement === input.current) input.current?.setSelectionRange(i, i < length ? i + 1 : i);
  };
  // once more when the new digits are in the field; at once above, because the next key may be faster than a render
  useLayoutEffect(() => mark(at, code.length), [at, code, focused]);

  function change(next: string, cursor: number) {
    if (busy.current) return;
    setCode(next);
    setNote(null);
    setFailed(false);
    select(cursor, next.length);
    if (next.length === LENGTH && next !== code) void check(next);
  }

  async function check(value: string) {
    if (busy.current || value.length !== LENGTH) return;
    busy.current = true;
    setNote(null);
    setFailed(false);
    setPhase("verifying");
    const calm = still();
    const started = performance.now();
    let result: VerifyResult | "unreachable";
    try {
      result = await verify(value);
    } catch {
      result = "unreachable";
    }
    if (result === "wrong" && performance.now() > deadline.current.expiry) result = "expired";
    // the hexagon is complete before it opens or closes, however fast the answer was
    if (!calm) await pause(Math.max(0, 1_000 - (performance.now() - started)));

    if (result === "ok") {
      settle(orbit.current, "middle");
      setPhase("merging");
      if (!calm) await pause(560);
      setPhase("done");
      input.current?.blur();
      await pause(calm ? 700 : 1_100);
      startTransition(() => leave.current?.requestSubmit());
      return; // stays locked: this page is finished
    }
    settle(orbit.current, "row");
    setPhase("refused");
    if (!calm) await pause(880);
    // a code that was never looked at can be sent again as it is
    const left = result === "unreachable" ? value : "";
    setCode(left);
    setPhase("typing");
    setFailed(true);
    setNote({ key: PROBLEM[result], tone: "alert" });
    busy.current = false;
    input.current?.focus();
    select(0, left.length);
  }

  async function resendCode() {
    if (busy.current || sending || wait > 0) return;
    busy.current = true;
    setSending(true);
    setNote(null);
    setFailed(false);
    let result: ResendResult | null = null;
    try {
      result = await resend();
    } catch {
      // shown below
    }
    busy.current = false;
    setSending(false);
    if (!result?.sent) return setNote({ key: result ? "auth.codeNotSent" : "otp.unreachable", tone: "alert" });
    startClocks(result.resendInS, result.expiresInS);
    setCode("");
    setNote({ key: "auth.codeSentAgain", tone: "status" });
    input.current?.focus();
    select(0, 0);
  }

  function onChange(e: ChangeEvent<HTMLInputElement>) {
    const next = digitsOf(e.target.value).slice(0, LENGTH);
    // what was not a digit is dropped, and the cursor stays where the digits end
    change(next, Math.min(digitsOf(e.target.value.slice(0, e.target.selectionStart ?? undefined)).length, next.length));
  }
  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = digitsOf(e.clipboardData.getData("text"));
    if (!pasted) return;
    const { selectionStart: a, selectionEnd: b } = e.currentTarget;
    const next = (pasted.length >= LENGTH ? pasted : code.slice(0, a ?? 0) + pasted + code.slice(b ?? code.length)).slice(0, LENGTH);
    change(next, next.length);
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: code.length }[e.key];
    if (to !== undefined && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      select(to);
    }
    // on an empty box, or a filled one, Backspace ends on the box before it
    if (e.key === "Backspace" && at < code.length && at > 0 && !busy.current) {
      e.preventDefault();
      change(code.slice(0, at) + code.slice(at + 1), at - 1);
    }
  }
  function onClick(e: MouseEvent<HTMLInputElement>) {
    const box = orbit.current?.firstElementChild?.getBoundingClientRect();
    const next = orbit.current?.children[1]?.getBoundingClientRect();
    if (box && next && !busy.current) select(Math.floor((e.clientX - box.left) / (next.left - box.left)));
  }
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void check(code);
  }

  const working = phase === "verifying" || phase === "merging";
  const done = phase === "done";
  const locked = phase !== "typing";
  const clock = `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`;
  return (
    <div className={`${styles.wrap} ${styles.root}`} data-phase={phase} data-failed={failed || undefined}>
      <div className={styles.card}>
        <div className={`${styles.swap} ${styles.badge}`} aria-hidden>
          <span data-off={done || undefined}><LockKeyhole size={21} /></span>
          <span data-off={!done || undefined}><ShieldCheck size={22} /></span>
        </div>
        <div className={`${styles.swap} mt-4`}>
          <div data-off={done || undefined}>
            <h1 className="heading text-[1.5rem]">{t("otp.title")}</h1>
            <p className="mt-2 text-[14px] text-muted">
              {t(emailed ? "otp.sentTo" : "otp.enterFor")}
              <br />
              {/* a long address breaks at the @ first */}
              <strong className="font-[600] text-ink [overflow-wrap:anywhere]">{email.slice(0, email.lastIndexOf("@"))}<wbr />{email.slice(email.lastIndexOf("@"))}</strong>
            </p>
          </div>
          <div data-off={!done || undefined}>
            <p className="heading text-[1.5rem] text-success-ink">{t("otp.done")}</p>
            <p className="mt-2 text-[14px] text-muted">{t("otp.doneSub")}</p>
          </div>
        </div>
        <p role="status" className="sr-only">{done ? t("otp.done") : working ? t("otp.verifying") : ""}</p>

        <Form onSubmit={onSubmit} noValidate>
          <div className={styles.stage}>
            <label htmlFor="code" className="sr-only">{t("auth.code")}</label>
            <input
              ref={input} id="code" name="code" className={styles.input} value={code} onChange={onChange} onPaste={onPaste} onKeyDown={onKeyDown} onClick={onClick}
              onFocus={() => { setFocused(true); select(code.length); }} onBlur={() => setFocused(false)} readOnly={locked}
              type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" spellCheck={false}
              aria-invalid={failed || undefined} aria-describedby={note ? "code-note" : undefined}
            />
            <div className={styles.shaker} aria-hidden>
              <div ref={orbit} className={styles.orbit}>
                {HEXAGON.map(([hx, hy], i) => {
                  const digit = code[i];
                  const active = phase === "typing" && focused && i === at;
                  return (
                    <span key={i} className={styles.cell} data-filled={digit ? "" : undefined} data-active={active ? "" : undefined} style={{ "--i": i, "--row": i - (LENGTH - 1) / 2, "--hx": hx, "--hy": hy } as React.CSSProperties}>
                      <span className={styles.face}>{digit ? <span key={digit} className={styles.digit}>{digit}</span> : active && <span className={styles.caret} />}</span>
                    </span>
                  );
                })}
              </div>
            </div>
            <span className={styles.ring} aria-hidden />
            <span className={styles.ring} aria-hidden />
            <span className={styles.seal} aria-hidden>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round"><path pathLength={1} d="m5 12.5 4.6 4.6L19 7.5" /></svg>
            </span>
            {note && <p id="code-note" key={note.key} role={note.tone} className={styles.message}>{t(note.key)}</p>}
          </div>
          <button type="submit" className={`btn btn-primary w-full ${styles.button}`} disabled={phase === "refused" || (!locked && code.length < LENGTH)} aria-busy={working || undefined}>
            {done ? <><ShieldCheck size={17} />{t("otp.verified")}</> : working ? <><Loader2 size={17} className="animate-spin" />{t("otp.verifying")}</> : <>{t("otp.submit")}<ArrowRight size={17} /></>}
          </button>
        </Form>
        <form ref={leave} action={proceed} hidden />

        <div className={`${styles.links} mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13.5px] text-muted`} inert={done}>
          <button type="button" className={`${styles.link} num`} disabled={wait > 0 || sending || locked} onClick={() => void resendCode()}>
            {t(sending ? "otp.sending" : wait > 0 ? "otp.resendIn" : "otp.resend", { time: clock })}
          </button>
          <Link href="/login" className={styles.link}>{t("otp.changeEmail")}</Link>
        </div>
        {children}
      </div>
    </div>
  );
}
