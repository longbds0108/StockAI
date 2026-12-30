"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import type { DashboardText } from "./screen";

/**
 * The picture of the warehouse comes with the page. The moving model replaces it when it is ready, and only where it can
 * run well: without WebGL in a worker, or for people who asked for less motion, the picture stays.
 */
export function WarehouseHero({ text, alt, picture }: { text: DashboardText; alt: string; picture: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  // the same words in a new object are no reason to build everything again
  const words = JSON.stringify(text);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let over = false;
    let visible = false;
    let scene: { run: (on: boolean) => void; stop: () => void } | null = null;
    let timer = 0;
    let idle = 0;
    const stop = () => {
      over = true;
      scene?.stop();
      scene = null;
      setOn(false);
    };
    const start = async () => {
      if (still.matches || over) return;
      const { startWarehouse } = await import("./start");
      if (over) return;
      const lite = window.matchMedia("(max-width: 767px)").matches;
      const made = await startWarehouse(box.current!, { text: JSON.parse(words) as DashboardText, lite, running: true, onReady: () => !over && setOn(true), onLost: stop });
      if (over) return made?.stop();
      scene = made;
      scene?.run(visible);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry!.isIntersecting;
      scene?.run(visible);
    }, { rootMargin: "80px" });
    observer.observe(ref.current!);
    const begin = () => void start().catch(stop);
    // Safari has no requestIdleCallback
    if ("requestIdleCallback" in window) idle = window.requestIdleCallback(begin, { timeout: 2500 });
    else timer = globalThis.setTimeout(begin, 600) as unknown as number;
    const onStill = () => still.matches && stop();
    still.addEventListener("change", onStill);
    return () => {
      observer.disconnect();
      still.removeEventListener("change", onStill);
      if (idle) window.cancelIdleCallback(idle);
      clearTimeout(timer);
      stop();
    };
  }, [words]);

  return (
    <div ref={ref} role="img" aria-label={alt} className="warehouse" data-scene={on ? "on" : "off"}>
      <Image src={picture} alt="" fill sizes="(min-width: 1280px) 760px, (min-width: 1024px) 60vw, 100vw" preload className="warehouse__picture" />
      <div ref={box} className="warehouse__scene" />
    </div>
  );
}
