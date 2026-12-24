import { addMemberSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { addMember, listMembers } from "@/lib/server/services/members";

export const runtime = "nodejs";
type P = { storeId: string };

export const GET = apiRoute<P>(async ({ actor, params }) => {
  const access = await requireStoreAccess(actor, params.storeId, "members.read");
  return { data: await listMembers(access) };
});

export const POST = apiRoute<P>(async ({ actor, params, body, requestId }) => {
  const access = await requireStoreAccess(actor, params.storeId, "members.manage");
  return { status: 201, data: await addMember(access, addMemberSchema.parse(body), requestId) };
});
