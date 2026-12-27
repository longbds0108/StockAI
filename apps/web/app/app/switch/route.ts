import { AppError } from "@stockai/shared";
import { getActor } from "@/lib/server/auth/actor";
import { ACTIVE_STORE_COOKIE } from "@/lib/server/active-store";
import { getEnv } from "@/lib/server/env";
import { assertSameOrigin } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { chosenLanguage } from "@/lib/server/text";
import { languageCookie } from "@/lib/i18n/language";
import { getRegion } from "@/lib/i18n/server";

export const runtime = "nodejs";

/** Sets the active-store preference cookie after re-checking membership. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const actor = await getActor();
    if (!actor) return Response.redirect(new URL("/login", getEnv().APP_URL), 303);
    const storeId = String((await req.formData()).get("storeId") ?? "");
    await requireStoreAccess(actor, storeId, "store.read");
    const secure = getEnv().APP_URL.startsWith("https://");
    const headers = new Headers({ location: "/app/dashboard" });
    headers.append("set-cookie", `${ACTIVE_STORE_COOKIE}=${storeId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`);
    // another store may have another language: the person goes on in the one they are reading
    if (!(await chosenLanguage())) headers.append("set-cookie", languageCookie((await getRegion()).language));
    return new Response(null, { status: 303, headers });
  } catch (err) {
    const status = err instanceof AppError ? err.status : 500;
    return new Response(null, { status });
  }
}
