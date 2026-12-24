import Link from "next/link";
import { Logo } from "@/components/marketing/Logo";
import { HeroBackground } from "@/components/marketing/HeroBackground";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div lang="vi" className="app-ui relative min-h-dvh overflow-hidden">
      <div className="pointer-events-none absolute inset-0 opacity-60">
        <HeroBackground />
      </div>
      <div className="relative flex min-h-dvh flex-col items-center px-5 py-10">
        <Link href="/" aria-label="StockAI">
          <Logo />
        </Link>
        <main className="mt-10 w-full max-w-[420px]">{children}</main>
      </div>
    </div>
  );
}
