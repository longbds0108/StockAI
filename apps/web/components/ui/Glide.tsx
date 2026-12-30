"use client";

import { useLayoutEffect, useRef } from "react";

const CHOSEN = ':scope > [aria-current="page"], :scope > [aria-pressed="true"]';

/**
 * A row of tabs or switches with one mark that slides to the chosen one. Its place is measured; until the page's script
 * runs, and when nothing is chosen, the chosen item is marked by its own style (`.tab`, `.segmented`).
 */
export function Glide(props: React.ComponentProps<"nav">) {
  const row = useRef<HTMLElement>(null);
  // no list of dependencies: the choice comes with the children
  useLayoutEffect(() => {
    const el = row.current!;
    const place = () => {
      const on = el.querySelector<HTMLElement>(CHOSEN);
      if (!on) return void el.removeAttribute("data-glide");
      for (const [k, v] of [["x", on.offsetLeft], ["y", on.offsetTop], ["w", on.offsetWidth], ["h", on.offsetHeight]] as const) el.style.setProperty(`--${k}`, `${v}px`);
      el.setAttribute("data-glide", "");
    };
    place();
    const seen = new ResizeObserver(place);
    for (const item of el.children) seen.observe(item);
    return () => seen.disconnect();
  });
  return <nav ref={row} {...props} />;
}
