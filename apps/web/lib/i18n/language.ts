import type { UiLanguage } from "@stockai/shared";

/** Holds the language a person chose, on every page from the landing page to the dashboard. Kept apart from the catalogs. */
export const LANGUAGE_COOKIE = "stockai_lang";
export const languageCookie = (language: UiLanguage) => `${LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=31536000; SameSite=Lax`;
