"use client";

import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { Logo } from "./Logo";
import { LINKS, NAV_ITEMS } from "@/lib/links";

export function Navbar() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <header
      className={`sticky top-0 z-50 transition-[background-color,box-shadow,backdrop-filter] duration-300 ${
        scrolled || open
          ? "bg-white/95 shadow-[0_1px_0_rgb(229_231_235/0.8)] backdrop-blur-md"
          : "bg-transparent"
      }`}
    >
      <nav className="container-page flex h-[72px] items-center justify-between" aria-label="Main">
        <a href="#top" aria-label="StockAI home" onClick={() => setOpen(false)}>
          <Logo />
        </a>

        <ul className="hidden items-center gap-9 md:flex">
          {NAV_ITEMS.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                className="text-[15px] font-[450] text-ink/80 transition-colors hover:text-ink"
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="hidden items-center gap-3 md:flex">
          <a href={LINKS.login} className="btn btn-ghost btn-sm">
            Log in
          </a>
          <a href={LINKS.getStarted} className="btn btn-dark btn-sm">
            Get Started
          </a>
        </div>

        <button
          type="button"
          className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-ink md:hidden"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={24} strokeWidth={1.8} /> : <Menu size={24} strokeWidth={1.8} />}
        </button>
      </nav>

      {open && (
        <div id="mobile-menu" className="h-[calc(100dvh-72px)] border-t border-line-soft bg-white md:hidden">
          <ul className="container-page flex flex-col py-3">
            {NAV_ITEMS.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="flex h-14 items-center border-b border-line-soft text-[17px] font-[500] text-ink"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="container-page mt-4 grid grid-cols-2 gap-3">
            <a href={LINKS.login} className="btn btn-ghost">
              Log in
            </a>
            <a href={LINKS.getStarted} className="btn btn-dark">
              Get Started
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
