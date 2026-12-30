import "server-only";
import type { Metadata } from "next";
import { cache } from "react";
import { languageOf } from "@stockai/shared";
import { findAppContext } from "../server/active-store";
import { chosenLanguage } from "../server/text";
import { DEFAULT_REGION, type I18n, type MessageKey, type Region, regionOf } from "./core";
import { makeI18n } from "./texts";

/**
 * Formats and language of this request, for every page from the landing page to the dashboard. Language: the reader's
 * own choice (cookie, also written when they pick the language of a new store), else the active store's, else English. Formats and time zone: the active store's.
 */
export const getRegion = cache(async (): Promise<Region> => {
  const [chosen, ctx] = [await chosenLanguage(), await findAppContext()];
  if (!ctx?.store) return { ...DEFAULT_REGION, language: chosen ?? DEFAULT_REGION.language, locale: chosen ?? DEFAULT_REGION.locale };
  return regionOf(ctx.store, chosen ?? languageOf(ctx.store.locale));
});

export const getI18n = cache(async (): Promise<I18n> => makeI18n(await getRegion()));

/** `export const generateMetadata = pageTitle("…")` */
export const pageTitle = (key: MessageKey) => async (): Promise<Metadata> => ({ title: (await getI18n()).t(key) });
