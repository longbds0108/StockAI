import type { UiLanguage } from "@stockai/shared";
import { i18nOf, type I18n, type Messages, type Params, type Region, textOf } from "./core";
import en from "./messages/en.json";
import vi from "./messages/vi.json";

/**
 * Every catalog, for the server only: a client component that imports this file sends all languages to the browser.
 * To add a language: add its catalog here and in client.tsx, and its code to UI_LANGUAGES in @stockai/shared.
 */
export const CATALOGS: Record<UiLanguage, Messages> = { en, vi };

export const translate = (language: UiLanguage, key: string, params?: Params): string => textOf(CATALOGS[language], key, params);
export const makeI18n = (region: Region): I18n => i18nOf(region, CATALOGS[region.language]);
