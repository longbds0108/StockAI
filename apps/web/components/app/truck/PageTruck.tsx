"use client";

import { useHeading } from "@/lib/client/router";
import { Truck } from "./Truck";
import css from "./truck.module.css";

/** Played once when the app is opened or loaded again. It is in the server's HTML, so it needs no script to start. */
export function Opening() {
  return (
    <div className={css.opening} aria-hidden data-testid="opening">
      <div className={css.curtain} />
      <div className={css.crossing}><Truck /></div>
    </div>
  );
}

/** Shown only when the page that was asked for is not there after a moment; most pages are faster. */
export function Waiting() {
  return useHeading() === null ? null : <div className={css.waiting} aria-hidden data-testid="page-truck"><Truck /></div>;
}
