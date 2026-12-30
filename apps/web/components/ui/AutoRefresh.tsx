"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const isTyping = () => document.activeElement instanceof HTMLInputElement && document.activeElement.type !== "file";

/** Reads the page again while someone else or a worker has to act, so that nobody needs to press reload. Stops after ten minutes. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const until = Date.now() + 10 * 60_000;
    const id = setInterval(() => {
      if (Date.now() > until) clearInterval(id);
      // an open dialog or a field in use is left alone
      else if (document.visibilityState === "visible" && !document.querySelector("[aria-modal=true]") && !isTyping()) router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
