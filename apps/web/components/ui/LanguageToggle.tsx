"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { languageCookie } from "@/lib/i18n/language";

const LANGUAGES = [
  { code: "en", short: "EN", name: "English" },
  { code: "vi", short: "VI", name: "Tiếng Việt" },
] as const;

/** EN / VI, the same control on the landing page and in the workspace. The choice is kept for every page. */
export function LanguageToggle({ language, label, className = "" }: { language: "en" | "vi"; label: string; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div role="group" aria-label={label} aria-busy={pending} className={`lang-toggle ${className}`}>
      {LANGUAGES.map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          aria-label={l.name}
          aria-pressed={language === l.code}
          onClick={() => {
            if (language === l.code) return;
            document.cookie = languageCookie(l.code);
            start(() => router.refresh());
          }}
        >
          <span>{l.short}</span>
        </button>
      ))}
    </div>
  );
}
