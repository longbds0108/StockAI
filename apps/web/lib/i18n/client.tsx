"use client";

import { createContext, useContext, useMemo } from "react";
import { DEFAULT_REGION, type I18n, makeI18n, type Region } from "./core";

const Context = createContext<Region>(DEFAULT_REGION);

export function I18nProvider({ region, children }: { region: Region; children: React.ReactNode }) {
  return <Context.Provider value={region}>{children}</Context.Provider>;
}

export function useI18n(): I18n {
  const region = useContext(Context);
  return useMemo(() => makeI18n(region), [region]);
}
