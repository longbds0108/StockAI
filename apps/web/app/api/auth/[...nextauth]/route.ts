import { auth, handlers } from "@/lib/server/auth/auth";
import { passkeyRequestAllowed } from "@/lib/server/auth/passkey-guard";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

const isPasskeyRoute = (pathname: string) => pathname.includes("/webauthn-options/") || pathname.endsWith("/callback/passkey");

async function guard(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl;
  if (!isPasskeyRoute(pathname)) return null;
  const signedIn = Boolean((await auth())?.user);
  let formAction: string | null = null;
  if (req.method === "POST") formAction = String((await req.clone().formData().catch(() => null))?.get("action") ?? "") || null;
  if (passkeyRequestAllowed({ pathname, searchParams, formAction, signedIn })) return null;
  return Response.json({ error: "Passkey registration requires a signed-in session." }, { status: 403 });
}

export async function GET(req: NextRequest) {
  return (await guard(req)) ?? handlers.GET(req);
}

export async function POST(req: NextRequest) {
  return (await guard(req)) ?? handlers.POST(req);
}
