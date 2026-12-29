"use client";

import { Component, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import type { DashboardText } from "./WarehouseDashboard";

const SmartWarehouseScene = dynamic(() => import("./SmartWarehouseScene"), { ssr: false });

/** A graphics card that draws WebGL 2, not a slow imitation of one. */
function canDraw() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

class KeepPicture extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * The picture of the warehouse comes with the page. The moving model replaces it when the page is idle, and only where it
 * can run well: without WebGL, or for people who asked for less motion, the picture stays.
 */
export function WarehouseHero({ text, alt, picture }: { text: DashboardText; alt: string; picture: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<"off" | "loading" | "on">("off");
  const [visible, setVisible] = useState(false);
  const [lite, setLite] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer = 0;
    let idle = 0;
    const start = () => {
      if (still.matches || !canDraw()) return;
      setLite(window.matchMedia("(max-width: 767px)").matches);
      setScene((s) => (s === "off" ? "loading" : s));
    };
    const observer = new IntersectionObserver(([entry]) => setVisible(entry!.isIntersecting), { rootMargin: "80px" });
    observer.observe(el);
    // Safari has no requestIdleCallback
    if ("requestIdleCallback" in window) idle = window.requestIdleCallback(start, { timeout: 2500 });
    else timer = globalThis.setTimeout(start, 600) as unknown as number;
    const onStill = () => {
      if (still.matches) setScene("off");
    };
    still.addEventListener("change", onStill);
    return () => {
      observer.disconnect();
      still.removeEventListener("change", onStill);
      if (idle) window.cancelIdleCallback(idle);
      clearTimeout(timer);
    };
  }, []);

  const onReady = useCallback(() => setScene((s) => (s === "loading" ? "on" : s)), []);
  const onLost = useCallback(() => setScene("off"), []);
  return (
    <div ref={ref} role="img" aria-label={alt} className="warehouse" data-scene={scene}>
      <Image src={picture} alt="" fill sizes="(min-width: 1280px) 760px, (min-width: 1024px) 60vw, 100vw" preload className="warehouse__picture" />
      {scene !== "off" && (
        <div className="warehouse__scene">
          <KeepPicture onFail={onLost}>
            <SmartWarehouseScene text={text} running={visible} lite={lite} onReady={onReady} onLost={onLost} />
          </KeepPicture>
        </div>
      )}
    </div>
  );
}
