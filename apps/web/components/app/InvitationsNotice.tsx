"use client";

import { useState } from "react";
import { UserPlus } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useRouter } from "@/lib/client/router";
import { useI18n } from "@/lib/i18n/client";
import { ROLE_LABEL } from "@/lib/i18n/labels";
import type { MyInvitationDto } from "@/lib/server/services/invitations";

/** Stores that asked the signed-in person to join. Nothing happens until they answer. */
export function InvitationsNotice({ invitations, className = "", goTo }: { invitations: MyInvitationDto[]; className?: string; /** where to go after joining; without it the page stays */ goTo?: string }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const idem = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  if (invitations.length === 0) return null;

  async function reply(i: MyInvitationDto, answer: "ACCEPT" | "DECLINE") {
    setBusy(true);
    setError(null);
    const res = await apiWrite("POST", `/api/v1/invitations/${i.id}`, { answer }, { key: idem.keyFor(`${i.id}:${answer}`) });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    idem.reset();
    toast(answer === "ACCEPT" ? t("invite.joined", { store: i.storeName }) : t("invite.declined"));
    if (answer === "ACCEPT" && goTo) return router.pushFresh(goTo);
    router.refresh();
  }

  return (
    <div className={`space-y-3 ${className}`} data-testid="invitations">
      {error && <p role="alert" className="alert-error">{fmt.error(error.code)}</p>}
      {invitations.map((i) => (
        <section key={i.id} className="app-card flex flex-wrap items-center gap-3 p-4 sm:px-5">
          <UserPlus size={18} className="shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1 basis-52">
            <p className="break-words text-[14px] font-[600]">{t("invite.title", { store: i.storeName, role: t(ROLE_LABEL[i.role]) })}</p>
            {i.invitedBy && <p className="break-words text-[12.5px] text-muted">{t("invite.by", { email: i.invitedBy })}</p>}
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => reply(i, "ACCEPT")}>{t("invite.accept")}</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => reply(i, "DECLINE")}>{t("invite.decline")}</button>
          </div>
        </section>
      ))}
    </div>
  );
}
