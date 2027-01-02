"use client";

import { useI18n } from "@/lib/i18n/client";
import { useState } from "react";
import { useRouter } from "@/lib/client/router";
import { UserPlus } from "lucide-react";
import { ASSIGNABLE_ROLES } from "@stockai/shared";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { ROLE_LABEL } from "@/lib/i18n/labels";
import { Form } from "@/components/ui/Form";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import type { InvitationDto } from "@/lib/server/services/invitations";
import type { MemberDto } from "@/lib/server/services/members";

export function MembersPanel({ storeId, members, invitations, canManage }: { storeId: string; members: MemberDto[]; invitations: InvitationDto[]; canManage: boolean }) {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const addKey = useIdempotencyKey();
  const editKey = useIdempotencyKey();
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<MemberDto | null>(null);

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { email: String(f.get("email") ?? "").trim(), role: String(f.get("role")) };
    setPending(true);
    setError(null);
    const res = await apiWrite<{ member?: MemberDto }>("POST", `/api/v1/stores/${storeId}/members`, body, { key: addKey.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!res.ok) return setError(res.error);
    addKey.reset();
    (e.target as HTMLFormElement).reset();
    toast(t(res.data.member ? "common.added" : "invite.sent", { email: body.email }));
    router.refresh();
  }

  async function cancel(invitationId: string) {
    setError(null);
    setPending(true);
    const res = await apiWrite("DELETE", `/api/v1/stores/${storeId}/invitations/${invitationId}`, undefined, { key: editKey.keyFor(`cancel:${invitationId}`) });
    setPending(false);
    if (!res.ok) return setError(res.error);
    editKey.reset();
    toast(t("invite.canceled"));
    router.refresh();
  }

  async function update(memberId: string, patch: { role?: string; active?: boolean }) {
    setError(null);
    setPending(true);
    const res = await apiWrite("PATCH", `/api/v1/stores/${storeId}/members/${memberId}`, patch, {
      key: editKey.keyFor(JSON.stringify({ memberId, ...patch })),
    });
    setPending(false);
    if (!res.ok) return setError(res.error);
    editKey.reset();
    toast(patch.active === false ? t("common.accessTurnedOff") : patch.active ? t("common.accessTurnedBackOn") : t("common.roleChanged"));
    router.refresh();
  }

  return (
    <div>
      {error && <p role="alert" className="alert-error mt-4">{fmt.error(error.code)}</p>}
      <ul className="divide-y divide-line-soft">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-3 py-3.5">
            <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-[600] ${m.active ? "bg-ink text-white" : "bg-canvas text-subtle ring-1 ring-line"}`}>
              {(m.name ?? m.email ?? "?").charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`truncate text-[13.5px] font-[580] ${m.active ? "" : "text-muted"}`}>{m.name ?? m.email}</p>
              <p className="truncate text-[12px] text-subtle">{m.email}</p>
            </div>
            {!m.active && <span className="badge badge-neutral">{t("common.off")}</span>}
            {canManage && m.role !== "OWNER" ? (
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <label className="sr-only" htmlFor={`role-${m.id}`}>{t("common.roleOf", { email: m.email })}</label>
                <select id={`role-${m.id}`} className="input h-9 flex-1 text-[13px] sm:w-36 sm:flex-none" value={m.role} disabled={pending} onChange={(e) => update(m.id, { role: e.target.value })}>
                  {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
                </select>
                <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => (m.active ? setConfirm(m) : update(m.id, { active: true }))}>
                  {m.active ? t("common.turnOff") : t("common.turnOn")}
                </button>
              </div>
            ) : (
              <span className={`badge ${m.role === "OWNER" ? "badge-accent" : "badge-neutral"}`}>{t(ROLE_LABEL[m.role])}</span>
            )}
          </li>
        ))}
        {invitations.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 py-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-canvas text-[13px] font-[600] text-subtle ring-1 ring-line">{i.email.charAt(0).toUpperCase()}</span>
            <div className="min-w-0 flex-1 basis-48">
              <p className="break-all text-[13.5px] font-[580] text-muted">{i.email}</p>
              <p className="text-[12px] text-subtle">{t("invite.waiting", { at: fmt.dateTime(i.expiresAt) })}</p>
            </div>
            <span className="badge badge-neutral">{t(ROLE_LABEL[i.role])}</span>
            {canManage && <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => cancel(i.id)}>{t("invite.cancel")}</button>}
          </li>
        ))}
      </ul>
      {canManage && (
        <Form onSubmit={add} className="mt-2 grid gap-3 rounded-xl bg-canvas p-4 ring-1 ring-line-soft sm:grid-cols-[1fr_160px_auto] sm:items-end" noValidate>
          <div>
            <label htmlFor="m-email" className="label">{t("invite.byEmail")}</label>
            <input id="m-email" name="email" type="email" required className="input" placeholder={t("common.staffYourstoreCom")} />
          </div>
          <div>
            <label htmlFor="m-role" className="label">{t("common.role")}</label>
            <select id="m-role" name="role" className="input" defaultValue="STAFF">
              {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
            </select>
          </div>
          <button type="submit" disabled={pending} className="btn btn-dark">
            <UserPlus size={16} />{" "}{t("invite.send")}
          </button>
          <p className="hint sm:col-span-3">{t("invite.tellThem")}</p>
        </Form>
      )}
      <ConfirmDialog
        open={!!confirm}
        tone="danger"
        title={t("common.turnOffAccess")}
        confirmLabel={t("common.turnOffAccess2")}
        pending={pending}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const m = confirm!;
          setConfirm(null);
          await update(m.id, { active: false });
        }}
      >
        <span className="font-[560] text-ink">{confirm?.email}</span>{" "}{t("common.willNoLongerBeAbleTo")}
      </ConfirmDialog>
    </div>
  );
}
