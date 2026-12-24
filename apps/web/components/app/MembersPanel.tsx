"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ASSIGNABLE_ROLES } from "@stockai/shared";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { errorText, ROLE_LABEL } from "@/lib/i18n/vi";
import type { MemberDto } from "@/lib/server/services/members";

export function MembersPanel({ storeId, members, canManage }: { storeId: string; members: MemberDto[]; canManage: boolean }) {
  const router = useRouter();
  const addKey = useIdempotencyKey();
  const editKey = useIdempotencyKey();
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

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
    router.refresh();
  }

  async function update(memberId: string, patch: { role?: string; active?: boolean }) {
    setError(null);
    const res = await apiWrite("PATCH", `/api/v1/stores/${storeId}/members/${memberId}`, patch, {
      key: editKey.keyFor(JSON.stringify({ memberId, ...patch })),
    });
    if (!res.ok) return setError(res.error);
    editKey.reset();
    router.refresh();
  }

  return (
    <div>
      {error && <p role="alert" className="alert-error mb-4">{errorText(error.code)}</p>}
      <ul className="divide-y divide-line-soft">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-3 py-3.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-[550]">{m.name ?? m.email}</p>
              <p className="truncate text-[13px] text-muted">{m.email}</p>
            </div>
            {!m.active && <span className="badge badge-neutral">Đã tắt</span>}
            {canManage && m.role !== "OWNER" ? (
              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor={`role-${m.id}`}>Vai trò</label>
                <select id={`role-${m.id}`} className="input h-9 w-auto text-[13.5px]" value={m.role} onChange={(e) => update(m.id, { role: e.target.value })}>
                  {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
                <button className="btn btn-ghost btn-sm" onClick={() => update(m.id, { active: !m.active })}>
                  {m.active ? "Tắt" : "Bật lại"}
                </button>
              </div>
            ) : (
              <span className="badge badge-neutral">{ROLE_LABEL[m.role]}</span>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <form onSubmit={add} className="mt-5 grid gap-3 border-t border-line-soft pt-5 sm:grid-cols-[1fr_180px_auto] sm:items-end" noValidate>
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
          <button type="submit" disabled={pending} className="btn btn-dark disabled:opacity-60">Thêm</button>
        </form>
      )}
    </div>
  );
}
