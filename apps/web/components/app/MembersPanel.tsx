"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "lucide-react";
import { ASSIGNABLE_ROLES } from "@stockai/shared";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { errorText, ROLE_LABEL } from "@/lib/i18n/vi";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import type { MemberDto } from "@/lib/server/services/members";

export function MembersPanel({ storeId, members, canManage }: { storeId: string; members: MemberDto[]; canManage: boolean }) {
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
    const res = await apiWrite("POST", `/api/v1/stores/${storeId}/members`, body, { key: addKey.keyFor(JSON.stringify(body)) });
    setPending(false);
    if (!res.ok) return setError(res.error);
    addKey.reset();
    (e.target as HTMLFormElement).reset();
    toast(`Đã thêm ${body.email}`);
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
    toast(patch.active === false ? "Đã tắt quyền truy cập" : patch.active ? "Đã bật lại quyền truy cập" : "Đã đổi vai trò");
    router.refresh();
  }

  return (
    <div>
      {error && <p role="alert" className="alert-error mt-4">{errorText(error.code)}</p>}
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
            {!m.active && <span className="badge badge-neutral">Đã tắt</span>}
            {canManage && m.role !== "OWNER" ? (
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <label className="sr-only" htmlFor={`role-${m.id}`}>Vai trò của {m.email}</label>
                <select id={`role-${m.id}`} className="input h-9 flex-1 text-[13px] sm:w-36 sm:flex-none" value={m.role} disabled={pending} onChange={(e) => update(m.id, { role: e.target.value })}>
                  {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
                <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => (m.active ? setConfirm(m) : update(m.id, { active: true }))}>
                  {m.active ? "Tắt" : "Bật lại"}
                </button>
              </div>
            ) : (
              <span className={`badge ${m.role === "OWNER" ? "badge-accent" : "badge-neutral"}`}>{ROLE_LABEL[m.role]}</span>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <form onSubmit={add} className="mt-2 grid gap-3 rounded-xl bg-canvas p-4 ring-1 ring-line-soft sm:grid-cols-[1fr_160px_auto] sm:items-end" noValidate>
          <div>
            <label htmlFor="m-email" className="label">Thêm thành viên bằng email</label>
            <input id="m-email" name="email" type="email" required className="input" placeholder="nhanvien@cuahang.vn" />
          </div>
          <div>
            <label htmlFor="m-role" className="label">Vai trò</label>
            <select id="m-role" name="role" className="input" defaultValue="STAFF">
              {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </div>
          <button type="submit" disabled={pending} className="btn btn-dark">
            <UserPlus size={16} /> Thêm
          </button>
        </form>
      )}
      <ConfirmDialog
        open={!!confirm}
        tone="danger"
        title="Tắt quyền truy cập?"
        confirmLabel="Tắt quyền truy cập"
        pending={pending}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const m = confirm!;
          setConfirm(null);
          await update(m.id, { active: false });
        }}
      >
        <span className="font-[560] text-ink">{confirm?.email}</span> sẽ không vào được cửa hàng này nữa. Bạn có thể bật lại bất cứ lúc nào.
      </ConfirmDialog>
    </div>
  );
}
