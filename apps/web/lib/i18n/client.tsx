"use client";

import { createContext, use, useContext, useMemo } from "react";
import dynamic from "next/dynamic";
import type { UiLanguage } from "@stockai/shared";
import { useEarlyPress } from "@/lib/client/early-press";
import { type I18n, i18nOf, type Messages, type Region } from "./core";

/** One file per language: the browser loads only the reader's own (each has about 2,500 texts). */
const LOAD: Record<UiLanguage, () => Promise<{ messages: Messages }>> = { en: () => import("./messages/en"), vi: () => import("./messages/vi") };
// written out a second time: Next only finds an import that stands inside dynamic()
const Preload: Record<UiLanguage, React.ComponentType> = { en: dynamic(() => import("./messages/en")), vi: dynamic(() => import("./messages/vi")) };

const loading = new Map<UiLanguage, Promise<Messages>>();
function messagesOf(language: UiLanguage) {
  let messages = loading.get(language);
  if (!messages) {
    messages = LOAD[language]().then((m) => m.messages);
    // a lost connection must not be remembered
    messages.catch(() => loading.delete(language));
    loading.set(language, messages);
  }
  return messages;
}

const Context = createContext<I18n | null>(null);

/** Gives everything below it its texts and formats. The page waits for the texts; it never shows keys. */
export function I18nProvider({ region, children }: { region: Region; children: React.ReactNode }) {
  const messages = use(messagesOf(region.language));
  const value = useMemo(() => i18nOf(region, messages), [region, messages]);
  const File = Preload[region.language];
  useEarlyPress();
  return (
    <Context.Provider value={value}>
      <File />
      {children}
    </Context.Provider>
  );
}

export function useI18n(): I18n {
  const value = useContext(Context);
  if (!value) throw new Error("No I18nProvider above this component");
  return value;
}
