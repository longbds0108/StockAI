"use client";

import { useLayoutEffect } from "react";

type Early = { press: { button: HTMLButtonElement; event: Event } | null; stop: () => void };
declare global {
  interface Window {
    __early?: Early;
  }
}

/**
 * The server's HTML shows a page before its script runs. A button pressed in that time would do nothing, and the
 * person would have to press again. This small script stands in the page itself and remembers the last such press.
 * Buttons of a form are left out: `Form` keeps them disabled until the script runs.
 */
const REMEMBER = `(function(){var w=window.__early={press:null,stop:function(){document.removeEventListener("click",on,true)}};function on(e){var b=e.target.closest&&e.target.closest("button");w.press=b&&!b.form?{button:b,event:e}:null}document.addEventListener("click",on,true)})()`;

export function RememberEarlyPress({ nonce }: { nonce?: string }) {
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: REMEMBER }} />;
}

/** Called where React has taken over the page: carries out the remembered press, once. */
export function useEarlyPress() {
  useLayoutEffect(() => {
    const early = window.__early;
    if (!early) return;
    early.stop();
    delete window.__early;
    // React may take over because of this very press; then it handles the press itself
    if (!early.press || early.press.event === window.event) return;
    const { button } = early.press;
    setTimeout(() => button.isConnected && button.click());
  }, []);
}
