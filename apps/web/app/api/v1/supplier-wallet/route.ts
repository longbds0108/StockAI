import { authorizeLink } from "@/lib/server/http/link-token";
import { publicRoute } from "@/lib/server/http/route";
import { proveWallet, viewWalletRequest } from "@/lib/server/services/supplier-wallet";

export const runtime = "nodejs";

/** What the supplier is asked to sign. The token is the credential, sent in a header (see link-token.ts). */
export const GET = publicRoute(async ({ req, url }) => ({ data: await viewWalletRequest({ token: await authorizeLink(req), address: url.searchParams.get("address") ?? undefined }) }));

export const POST = publicRoute(async ({ req, body, requestId }) => {
  const b = (body ?? {}) as { address?: unknown; signature?: unknown };
  return { data: await proveWallet({ token: await authorizeLink(req), address: b.address, signature: b.signature }, requestId) };
});
