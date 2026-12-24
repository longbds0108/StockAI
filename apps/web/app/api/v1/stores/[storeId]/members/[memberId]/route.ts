import { updateMemberSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { updateMember } from "@/lib/server/services/members";

export const runtime = "nodejs";
type P = { storeId: string; memberId: string };

export const PATCH = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "members.manage");
  return { data: await updateMember(access, params.memberId, updateMemberSchema.parse(body), requestId) };
});
