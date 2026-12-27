import { handlers } from "@/lib/server/auth/auth";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/**
 * Sign-in codes are checked by the sign-in page only, where every try is counted (auth/email-code.ts). The address where
 * Auth.js itself takes them would accept any number of tries, so it does not exist from the outside.
 */
const closed = (req: NextRequest) => (/\/callback\/email\/?$/i.test(req.nextUrl.pathname) ? Response.json({ error: "Not found" }, { status: 404 }) : null);

export async function GET(req: NextRequest) {
  return closed(req) ?? handlers.GET(req);
}

export async function POST(req: NextRequest) {
  return closed(req) ?? handlers.POST(req);
}
