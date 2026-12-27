"use client";

import { useSyncExternalStore } from "react";

/** "corner": in the corner. "edge": folded away at the edge. "hidden": not shown; the assistant's own page brings it back. */
export type CompanionSetting = "corner" | "edge" | "hidden";
const KEY = "stockai.companion";
const CHANGED = "stockai:companion";

function read(): CompanionSetting {
  const v = localStorage.getItem(KEY);
  return v === "edge" || v === "hidden" ? v : "corner";
}
function subscribe(tell: () => void) {
  window.addEventListener(CHANGED, tell);
  window.addEventListener("storage", tell);
  return () => {
    window.removeEventListener(CHANGED, tell);
    window.removeEventListener("storage", tell);
  };
}
export function saveCompanionSetting(v: CompanionSetting) {
  localStorage.setItem(KEY, v);
  window.dispatchEvent(new Event(CHANGED));
}
/** null on the server: it cannot know */
export const useCompanionSetting = () => useSyncExternalStore<CompanionSetting | null>(subscribe, read, () => null);
