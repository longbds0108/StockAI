import { answerInvitationSchema } from "@stockai/shared";
import { apiRoute } from "@/lib/server/http/route";
import { answerInvitation } from "@/lib/server/services/invitations";

export const runtime = "nodejs";

/** The invited person answers. They do not belong to the store yet: the address they signed in with is the permission. */
export const POST = apiRoute<{ invitationId: string }>(async ({ actor, params, body, requestId }) => ({
  data: await answerInvitation(actor, params.invitationId, answerInvitationSchema.parse(body).answer, requestId),
}));
