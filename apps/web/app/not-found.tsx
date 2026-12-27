import Link from "next/link";
import { Logo } from "@/components/marketing/Logo";
import { getI18n } from "@/lib/i18n/server";

export default async function NotFound() {
  const { t } = await getI18n();
  return (
    <main className="container-page flex min-h-dvh flex-col items-start justify-center gap-4">
      <Logo />
      <h1 className="title mt-4">{t("notFound.title")}</h1>
      <p className="text-[16px] text-muted">{t("notFound.text")}</p>
      <Link href="/" className="btn btn-primary mt-2">
        {t("notFound.home")}
      </Link>
    </main>
  );
}
