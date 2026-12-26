"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Reads the page again while someone else has to act, so that nobody needs to press reload. Stops after ten minutes. */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const until = Date.now() + 10 * 60_000;
    const id = setInterval(() => {
      if (Date.now() > until) clearInterval(id);
      // an open dialog or a field in use is left alone
      else if (document.visibilityState === "visible" && !document.querySelector("[aria-modal=true]") && !(document.activeElement instanceof HTMLInputElement)) router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
