import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { getI18n } from "@/lib/i18n/server";
import { RememberEarlyPress } from "@/lib/client/early-press";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("landing.metaTitle"), description: t("landing.metaDescription") };
}

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { language } = await getI18n();
  const nonce = (await headers()).get("x-nonce") ?? undefined; // from proxy.ts
  return (
    <html lang={language} data-scroll-behavior="smooth" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>
        <RememberEarlyPress nonce={nonce} />
        {children}
      </body>
    </html>
  );
}
