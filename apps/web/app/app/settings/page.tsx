import { getI18n, pageTitle } from "@/lib/i18n/server";
import Link from "next/link";
import { Bell, Bot, CircleDashed, Database, KeyRound, LogOut, Plug, Store, Users, type LucideIcon } from "lucide-react";
import { MembersPanel } from "@/components/app/MembersPanel";
import { PasskeyManager } from "@/components/app/PasskeyManager";
import { getDb } from "@/lib/server/db";
import { getActor } from "@/lib/server/auth/actor";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { signOut } from "@/lib/server/auth/auth";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { LanguageSwitch } from "@/components/app/RegionFields";
import { StoreRegionForm } from "@/components/app/StoreRegionForm";
import { listMembers } from "@/lib/server/services/members";
import { CATEGORY_LABEL, MODE_LABEL, ROLE_LABEL } from "@/lib/i18n/labels";

export const generateMetadata = pageTitle("settings.settingsPageTitle");

const TABS: { key: string; label: string; icon: LucideIcon; soon?: string }[] = [
  { key: "store", label: "common.store", icon: Store },
  { key: "team", label: "settings.membersAndPermissions", icon: Users },
  { key: "notifications", label: "common.notifications", icon: Bell, soon: "M6" },
  { key: "ai", label: "common.aiAssistant", icon: Bot, soon: "M2–M5" },
  { key: "security", label: "settings.security", icon: KeyRound },
  { key: "integrations", label: "settings.integrations", icon: Plug, soon: "M5" },
  { key: "privacy", label: "settings.dataAndPrivacy", icon: Database, soon: "M6" },
];

const ROLE_SCOPE: Record<keyof typeof ROLE_LABEL, string> = {
  OWNER: "settings.fullAccessMembersActivityLogBudget",
  MANAGER: "settings.editsProductsManagesSuppliersApprovesQuotes",
  STAFF: "settings.addsProductsCountsStockReceivesGoods",
  VIEWER: "settings.viewsDataOnlyChangesNothing",
};

/** Removes one of the signed-in user's own passkeys (never another user's). */
async function removePasskey(credentialID: string) {
  "use server";
  const actor = await getActor();
  if (!actor) return;
  const db = getDb();
  const own = await db.authenticator.findFirst({ where: { credentialID, userId: actor.userId } });
  if (!own) return;
  await db.$transaction([
    db.authenticator.delete({ where: { userId_credentialID: { userId: actor.userId, credentialID } } }),
    db.account.deleteMany({ where: { userId: actor.userId, provider: "passkey", providerAccountId: own.providerAccountId } }),
  ]);
}

async function doSignOut() {
  "use server";
  await signOut({ redirectTo: "/" });
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { t, fmt } = await getI18n();
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "store.read");
  const { tab: raw } = await searchParams;
  const tab = TABS.find((x) => x.key === raw) ?? TABS[0]!;
  const canSeeMembers = hasPermission(access, "members.read");
  const members = tab.key === "team" && canSeeMembers ? await listMembers(access) : [];
  const [passkeys, accounts] =
    tab.key === "security"
      ? await Promise.all([
          getDb().authenticator.findMany({ where: { userId: actor.userId }, orderBy: { createdAt: "asc" } }),
          getDb().account.findMany({ where: { userId: actor.userId }, select: { provider: true } }),
        ])
      : [[], []];
  const methods = [
    "Email",
    ...(accounts.some((a) => a.provider === "google") ? ["Google"] : []),
    ...(passkeys.length ? ["Passkey"] : []),
  ];

  return (
    <>
      <PageHeader title={t("common.settings")} subtitle={t("settings.storeDetailsMembersAndYourAccount")} />
      <nav aria-label={t("settings.settingsSections")} className="tabs -mx-4 mb-6 px-4 sm:mx-0 sm:px-0">
        {TABS.map((x) => (
          <Link key={x.key} href={x.key === "store" ? "/app/settings" : `/app/settings?tab=${x.key}`} aria-current={x.key === tab.key ? "page" : undefined} className="tab">
            <x.icon size={15} />
            {t(x.label)}
            {x.soon && <span className="text-[10.5px] font-[500] text-subtle">{t("settings.comingSoon")}</span>}
          </Link>
        ))}
      </nav>

      {tab.key === "store" && (
        <section className="app-card max-w-3xl">
          <div className="card-head">
            <h2 className="card-title">{t("settings.storeDetails")}</h2>
          </div>
          <dl className="grid gap-x-6 gap-y-5 px-5 py-5 text-[13.5px] sm:grid-cols-2 sm:px-6">
            <Item label={t("common.storeName")} value={store.name} />
            <Item label={t("common.businessType")} value={t(CATEGORY_LABEL[store.category as keyof typeof CATEGORY_LABEL])} />
            <Item label={t("common.mode")} value={t(MODE_LABEL[store.mode])} />
            <Item label={t("settings.timeZone")} value={store.timezone === "Asia/Ho_Chi_Minh" ? t("settings.vietnamTimeGmt7") : store.timezone} />
            <Item label={t("region.storeCurrency")} value={store.currency} />
            <Item label={t("settings.yourRole")} value={t(ROLE_LABEL[store.role])} />
            <Item label={t("settings.createdOn")} value={fmt.dateTime(store.createdAt)} />
            {store.isSynthetic && <Item label={t("settings.data")} value={t("settings.sampleDataSynthetic")} />}
          </dl>
          <StoreRegionForm key={`${store.country}-${store.locale}-${store.timezone}-${store.currency}-${store.unitSystem}`} storeId={store.id} region={store} canEdit={hasPermission(access, "store.update")} />
          <div className="border-t border-line-soft px-5 py-5 sm:px-6">
            <p className="label">{t("region.yourLanguage")}</p>
            <div className="sm:max-w-[240px]">
              <LanguageSwitch />
            </div>
            <p className="hint">{t("region.yourLanguageHint")}</p>
          </div>
        </section>
      )}

      {tab.key === "team" && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">{t("common.members")}</h2>
              {canSeeMembers && <span className="text-[12px] text-muted">{t("settings.active", { count: members.filter((m) => m.active).length })}</span>}
            </div>
            <div className="px-5 pb-5 sm:px-6">
              {canSeeMembers ? (
                <MembersPanel storeId={store.id} members={members} canManage={hasPermission(access, "members.manage")} />
              ) : (
                <p className="py-5 text-[13.5px] text-muted">{t("settings.onlyTheStoreOwnerAndManagers")}</p>
              )}
            </div>
          </section>
          <section className="app-card self-start">
            <div className="card-head">
              <h2 className="card-title">{t("settings.permissionsByRole")}</h2>
            </div>
            <ul className="divide-y divide-line-soft">
              {(Object.keys(ROLE_SCOPE) as (keyof typeof ROLE_SCOPE)[]).map((r) => (
                <li key={r} className="px-5 py-3">
                  <p className="text-[13px] font-[600]">{t(ROLE_LABEL[r])}</p>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{t(ROLE_SCOPE[r])}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {tab.key === "security" && (
        <div className="max-w-3xl space-y-5">
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">{t("settings.accountAndSignIn")}</h2>
            </div>
            <dl className="grid gap-x-6 gap-y-5 px-5 py-5 text-[13.5px] sm:grid-cols-2 sm:px-6">
              <Item label={t("common.email")} value={actor.email ?? "—"} />
              <Item label={t("settings.signInMethodsAvailable")} value={methods.join(", ")} />
              <Item label={t("settings.sessionLength")} value={t("settings.30DaysThenYouNeedTo")} />
              <Item label={t("settings.blockchainWallet")} value={t("settings.notNeededForThisStore")} />
            </dl>
            <div className="flex justify-end border-t border-line-soft px-5 py-3.5 sm:px-6">
              <form action={doSignOut}>
                <button className="btn btn-ghost">
                  <LogOut size={16} />{" "}{t("common.signOut")}
                </button>
              </form>
            </div>
          </section>
          <section className="app-card">
            <div className="card-head">
              <h2 className="card-title">{t("settings.passkey")}</h2>
              <span className="text-[12px] text-muted">{t("settings.passkey2", { count: passkeys.length })}</span>
            </div>
            <div className="px-5 py-5 sm:px-6">
              <PasskeyManager
                remove={removePasskey}
                passkeys={passkeys.map((p) => ({
                  id: p.credentialID,
                  deviceType: p.credentialDeviceType,
                  backedUp: p.credentialBackedUp,
                  createdAt: p.createdAt.toISOString(),
                  createdLabel: fmt.dateTime(p.createdAt.toISOString()),
                }))}
              />
            </div>
          </section>
        </div>
      )}

      {tab.soon && (
        <section className="app-card max-w-3xl">
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-canvas text-subtle ring-1 ring-line-soft">
              <CircleDashed size={20} />
            </span>
            <h2 className="mt-4 text-[15px] font-[620]">{t("settings.hasNoSettingsYet", { label: t(tab.label) })}</h2>
            <p className="mt-1 max-w-sm text-[13px] text-muted">{t("settings.thisSectionStartsWorkingInMilestone", { soon: tab.soon })}</p>
          </div>
        </section>
      )}
    </>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[12px] font-[540] text-subtle">{label}</dt>
      <dd className="mt-1 font-[560] text-ink">{value}</dd>
    </div>
  );
}
