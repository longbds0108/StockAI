"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { LINKS } from "@/lib/links";
import { Logo } from "./Logo";

type Labels = Record<"home" | "nav" | "openMenu" | "closeMenu" | "product" | "how" | "docs" | "logIn" | "getStarted" | "language", string>;

/** Labels come from the server, so the browser does not download both catalogs. */
export function Navbar({ labels, language }: { labels: Labels; language: "en" | "vi" }) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const items = [
    { label: labels.product, href: LINKS.product },
    { label: labels.how, href: LINKS.how },
    { label: labels.docs, href: LINKS.docs },
  ];

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <header className={`sticky top-0 z-50 border-b transition-colors duration-200 ${scrolled || open ? "border-line-soft bg-white" : "border-transparent"}`}>
      <nav className="container-page flex h-16 items-center gap-2 md:h-[72px]" aria-label={labels.nav}>
        <Link href="/#top" aria-label={labels.home} onClick={() => setOpen(false)} className="mr-auto inline-flex min-h-11 items-center md:mr-8">
          <Logo />
        </Link>

        <ul className="mr-auto hidden items-center gap-2 md:flex">
          {items.map((item) => (
            <li key={item.href}>
              <a href={item.href} className="inline-flex h-11 items-center rounded-lg px-3 text-[14px] font-medium text-ink hover:bg-surface">
                {item.label}
              </a>
            </li>
          ))}
        </ul>

        <LanguageToggle language={language} label={labels.language} />
        <a href={LINKS.login} className="btn btn-ghost btn-sm ml-2 hidden md:inline-flex">
          {labels.logIn}
        </a>
        <a href={LINKS.getStarted} className="btn btn-primary btn-sm hidden md:inline-flex">
          {labels.getStarted}
        </a>

        <button
          type="button"
          className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink md:hidden"
          aria-label={open ? labels.closeMenu : labels.openMenu}
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X size={24} strokeWidth={1.8} /> : <Menu size={24} strokeWidth={1.8} />}
        </button>
      </nav>

      {open && (
        <div id="mobile-menu" className="absolute inset-x-0 top-full h-[calc(100dvh-64px)] border-t border-line-soft bg-white md:hidden">
          <ul className="container-page flex flex-col py-2">
            {items.map((item) => (
              <li key={item.href}>
                <a href={item.href} onClick={() => setOpen(false)} className="flex h-14 items-center border-b border-line-soft text-[16px] font-medium text-ink">
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="container-page mt-4 grid grid-cols-2 gap-3">
            <a href={LINKS.login} className="btn btn-ghost">
              {labels.logIn}
            </a>
            <a href={LINKS.getStarted} className="btn btn-primary">
              {labels.getStarted}
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
