"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

const noop = () => () => {};

/** Renders overlays on document.body so no transformed ancestor can trap position:fixed. */
export function Portal({ children }: { children: React.ReactNode }) {
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  return mounted ? createPortal(<div className="app-ui ws">{children}</div>, document.body) : null;
}
