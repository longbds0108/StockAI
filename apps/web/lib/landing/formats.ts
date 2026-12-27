import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { isTimeZone } from "@stockai/shared";
import { getI18n } from "@/lib/i18n/server";
import { storeToday } from "@/lib/server/services/sales";
import { sampleFormats } from "./sample";

/** One "today" for the whole landing page: the visitor's own, by the time zone Vercel reads from their address. Elsewhere, Vietnam's. */
export const landingFormats = cache(async () => {
  const zone = (await headers()).get("x-vercel-ip-timezone");
  return sampleFormats((await getI18n()).language, storeToday(isTimeZone(zone) ? zone : "Asia/Ho_Chi_Minh"));
});
