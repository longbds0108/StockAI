"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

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
    for (const el of list.current?.children ?? []) io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="mt-8 grid lg:mt-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-20">
      <ol ref={list} className="space-y-9 lg:space-y-0 lg:border-l lg:border-line">
        {steps.map((s, i) => (
          <li
            key={s.name}
            data-step={i}
            className={`relative lg:-ml-px lg:flex lg:min-h-[58vh] lg:flex-col lg:justify-center lg:border-l-2 lg:pl-10 lg:transition-colors lg:duration-300 ${active === i ? "lg:border-primary" : "lg:border-transparent"}`}
          >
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
        <div className="sticky top-[calc(50vh-228px)] grid h-[520px]">
          {steps.map((s, i) => (
            <div
              key={s.name}
              aria-hidden={active !== i}
              className={`story-panel col-start-1 row-start-1 flex flex-col justify-center rounded-2xl border border-line bg-white p-10 ${active === i ? "" : "invisible opacity-0"}`}
            >
              {s.visual}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
