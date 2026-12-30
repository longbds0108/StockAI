import { getI18n } from "@/lib/i18n/server";
import Link from "@/components/ui/Link";
import { SearchX } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";

export default async function NotFound() {
  const { t } = await getI18n();
  return (
    <div className="app-card mx-auto mt-6 max-w-lg">
      <EmptyState icon={SearchX} title={t("not.notFound")} action={<Link href="/app/dashboard" className="btn btn-ghost">{t("common.backToOverview")}</Link>}>
        {t("not.thisPageOrRecordDoesNot")}
      </EmptyState>
    </div>
  );
}
