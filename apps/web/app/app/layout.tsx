import { cookies } from "next/headers";
import { AppShell } from "@/components/app/shell/AppShell";
import { getAppContext } from "@/lib/server/active-store";
import { signOut } from "@/lib/server/auth/auth";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { ROLE_LABEL } from "@/lib/i18n/vi";

async function doSignOut() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { actor, stores, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const collapsed = (await cookies()).get("stockai_sidebar")?.value === "1";
  const pick = (s: typeof store) => ({ id: s.id, name: s.name, mode: s.mode, isSynthetic: s.isSynthetic });

  return (
    <div lang="vi">
      <AppShell
        initialCollapsed={collapsed}
        stores={stores.map(pick)}
        store={pick(store)}
        user={{ email: actor.email ?? "Tài khoản", roleLabel: ROLE_LABEL[store.role] }}
        canAudit={hasPermission(access, "audit.read")}
        signOut={doSignOut}
      >
        {children}
      </AppShell>
    </div>
  );
}
