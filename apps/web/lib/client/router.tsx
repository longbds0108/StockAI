"use client";

import { createContext, useCallback, useContext, useMemo, useOptimistic, useTransition } from "react";
import { useRouter as useNextRouter } from "next/navigation";

const Start = createContext<(work: () => void, href?: string) => void>((work) => work());
const Heading = createContext<string | null>(null);

/** The page that was asked for and is not there yet; null while nothing is on its way. */
export const useHeading = () => useContext(Heading);

/**
 * Next's router for the workspace. After an action the page is read again; until the new figures are there, a thin bar
 * at the top says that something is happening. Pages opened a moment ago are kept in the browser (next.config.ts), so
 * a change must be followed by `refresh` or `pushFresh`: both forget the kept pages.
 */
export function useRouter() {
  const next = useNextRouter();
  const start = useContext(Start);
  return useMemo(
    () => ({
      push: (href: string) => start(() => next.push(href), href),
      refresh: () => start(() => next.refresh()),
      pushFresh: (href: string) =>
        start(() => {
          // first forget, then open: the other way round a kept page could show for a moment
          next.refresh();
          next.push(href);
        }, href),
    }),
    [next, start],
  );
}

/** Asks for a page before it is opened. Pages asked for or opened less than half a minute ago are not asked for again. */
export function usePrefetch() {
  const { prefetch } = useNextRouter();
  return useCallback((href: string) => {
    if (href.startsWith("/app/") && href !== location.pathname + location.search) prefetch(href, { kind: "full" });
  }, [prefetch]);
}

export function RouterProgress({ children }: { children: React.ReactNode }) {
  const [pending, startTransition] = useTransition();
  const [heading, setHeading] = useOptimistic<string | null>(null);
  const start = useCallback((work: () => void, href?: string) => startTransition(() => {
    if (href) setHeading(href);
    work();
  }), [setHeading]);
  return (
    <Start.Provider value={start}>
      {pending && <div className="progress-line" aria-hidden />}
      <Heading.Provider value={heading}>{children}</Heading.Provider>
    </Start.Provider>
  );
}
