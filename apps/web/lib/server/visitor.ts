import { headers } from "next/headers";
import { UI_LANGUAGES } from "@stockai/shared";
import { DEFAULT_REGION } from "@/lib/i18n/core";
import { chosenLanguage } from "./text";

/** On a page without an account we only know the browser: its chosen language, then Accept-Language, then English. */
export async function visitorLanguage() {
  const wanted = ((await headers()).get("accept-language") ?? "").split(",").map((x) => x.trim().slice(0, 2).toLowerCase());
  return (await chosenLanguage()) ?? UI_LANGUAGES.find((l) => l === wanted.find((w) => (UI_LANGUAGES as readonly string[]).includes(w))) ?? DEFAULT_REGION.language;
}
