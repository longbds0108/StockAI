import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, newNonce } from "@/lib/csp";

/**
 * Gives every page a nonce of its own (ADR-011): the browser learns it from the policy, and the page puts it on its inline
 * scripts. Next reads it from the same header of the request; app/layout.tsx reads `x-nonce` for the one script of ours.
 * Nothing else belongs here: sign-in and permissions are checked where the data is read (requireStoreAccess).
 */
export function proxy(request: NextRequest) {
  const nonce = newNonce();
  const policy = contentSecurityPolicy({ development: process.env.NODE_ENV === "development", nonce });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  // only our own policy may name the nonce, never one that the visitor sent along
  headers.delete("Content-Security-Policy");
  headers.set("Content-Security-Policy-Report-Only", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy-Report-Only", policy);
  return response;
}

export const config = {
  matcher: [
    {
      // pages only; next.config.ts sends a policy without a nonce for exactly the paths left out here
      source: "/((?!api/|_next/|images/|icon.svg$).*)",
      // data for a page that is already open (a link, a refresh): it is no page and runs no script
      missing: [{ type: "header", key: "rsc" }],
    },
  ],
};
