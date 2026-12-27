"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";

type Step = { name: string; count: string; title: string; text: string; visual: ReactNode };

/** The steps scroll past; on a wide screen their picture stays in view and changes with them. */
export function AgentStory({ steps }: { steps: Step[] }) {
  const [active, setActive] = useState(0);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const el of list.current?.querySelectorAll("[data-step]") ?? []) io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="mt-8 grid lg:mt-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-20">
      <ol ref={list} className="story-rail relative space-y-9 lg:space-y-0" style={{ "--at": (active + 1) / steps.length } as React.CSSProperties}>
        {steps.map((s, i) => (
          <li key={s.name} data-step={i} className="relative lg:flex lg:min-h-[52vh] lg:flex-col lg:justify-center lg:pl-16">
            <span
              aria-hidden
              className={`absolute top-1/2 left-0 z-10 hidden h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[14px] font-semibold transition-colors duration-300 lg:inline-flex ${i <= active ? "bg-primary-deep text-white" : "bg-white text-muted ring-1 ring-line"}`}
            >
              {i + 1}
            </span>
            <p className="text-[14px] text-muted">{s.count}</p>
            <h3 className="mt-1">
              <span className="block text-[32px] leading-[1.1] font-bold tracking-[-0.03em] text-primary-deep lg:text-[48px]">{s.name}</span>
              <span className="mt-2 block text-[20px] leading-[1.3] font-semibold">{s.title}</span>
            </h3>
            <p className="mt-2 max-w-[30rem] text-[16px] leading-[1.6] text-muted">{s.text}</p>
            <div className="tile mt-4 lg:hidden">{s.visual}</div>
          </li>
        ))}
      </ol>

      <div className="hidden lg:block">
        <div className="sticky top-[calc(50vh-256px)]">
          <div className="story-glow" aria-hidden />
          <div className="relative overflow-hidden rounded-[24px] border border-line-soft bg-white shadow-[0_30px_60px_-30px_rgb(16_24_40/0.25),0_50px_100px_-50px_rgb(244_81_44/0.5)]">
            <div className="flex h-14 items-center justify-between border-b border-line-soft px-6">
              <p className="inline-flex items-center gap-2 text-[14px] font-semibold">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary-deep text-white" aria-hidden>
                  <Sparkles size={14} />
                </span>
                {steps[active]!.name}
              </p>
              <span className="flex items-center gap-1.5" aria-hidden>
                {steps.map((s, i) => (
                  <span key={s.name} className={`h-1.5 rounded-full transition-[width,background-color] duration-300 ${i === active ? "w-7 bg-primary" : i < active ? "w-1.5 bg-primary-soft" : "w-1.5 bg-line"}`} />
                ))}
              </span>
              <span className="text-[12px] text-muted tabular-nums">{steps[active]!.count}</span>
            </div>
            <div className="grid h-[500px]">
              {steps.map((s, i) => (
                <div key={s.name} aria-hidden={active !== i} className={`story-panel col-start-1 row-start-1 flex flex-col justify-center px-10 py-8 ${active === i ? "" : "invisible opacity-0"}`}>
                  {s.visual}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
