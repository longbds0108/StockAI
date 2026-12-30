"use client";

import { useEffect, useRef } from "react";
import NextLink from "next/link";
import { usePrefetch, useRouter } from "@/lib/client/router";

/** Time the pointer rests on a link before its page is asked for: passing over a list loads nothing. */
const REST_MS = 70;

/**
 * Link for the workspace. Next would ask the server about every link on the screen; this one asks for the page a
 * person is about to open, as soon as the pointer rests on its link, so it is often there at the click. While a page is on its way, the bar at the top moves.
 */
export default function Link({ href, ...props }: Omit<React.ComponentProps<typeof NextLink>, "href" | "prefetch" | "onNavigate" | "onPointerEnter" | "onPointerLeave"> & { href: string }) {
  const router = useRouter();
  const prefetch = usePrefetch();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <NextLink
      {...props}
      href={href}
      prefetch={false}
      onNavigate={(e) => {
        e.preventDefault();
        router.push(href);
      }}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") timer.current = setTimeout(() => prefetch(href), REST_MS);
      }}
      onPointerLeave={() => clearTimeout(timer.current)}
    />
  );
}
