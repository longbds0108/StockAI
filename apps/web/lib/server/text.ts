import { cookies } from "next/headers";
import { isUiLanguage, languageOf, type UiLanguage } from "@stockai/shared";
import { type I18n, regionOf } from "../i18n/core";
import { makeI18n } from "../i18n/texts";
import { LANGUAGE_COOKIE } from "../i18n/language";
import { getDb } from "./db";
import type { Tx } from "./services/procurement-common";

/** Texts written by the server (ADR-005): import messages, stored reasons, messages for suppliers. */

const REGION = { locale: true, country: true, timezone: true, currency: true, unitSystem: true } as const;
type StoreRegion = { locale: string; country: string | null; timezone: string; currency: string; unitSystem: string };

/** The language the person chose, on any page or for a new store; null outside a request or without a choice. */
export async function chosenLanguage(): Promise<UiLanguage | null> {
  try {
    const v = (await cookies()).get(LANGUAGE_COOKIE)?.value;
    return isUiLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

/** For text that is stored and read by the whole store: the store's own language. */
export async function storeI18n(storeId: string, db: Pick<Tx, "store"> = getDb()): Promise<I18n> {
  const store: StoreRegion = await db.store.findUniqueOrThrow({ where: { id: storeId }, select: REGION });
  return makeI18n(regionOf(store, languageOf(store.locale)));
}

/** For text sent back to the person asking: their language, the store's formats. */
export async function readerI18n(storeId: string): Promise<I18n> {
  const store: StoreRegion = await getDb().store.findUniqueOrThrow({ where: { id: storeId }, select: REGION });
  return makeI18n(regionOf(store, (await chosenLanguage()) ?? languageOf(store.locale)));
}
