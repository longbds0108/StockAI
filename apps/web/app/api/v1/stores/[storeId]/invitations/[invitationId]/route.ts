import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { cancelInvitation } from "@/lib/server/services/invitations";

export const runtime = "nodejs";

export const DELETE = apiRoute<{ storeId: string; invitationId: string }>(async ({ actor, params, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "members.manage");
  return { data: await cancelInvitation(access, params.invitationId, requestId) };
});
