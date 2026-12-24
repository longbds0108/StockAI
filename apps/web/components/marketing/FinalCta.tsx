import { ArrowRight } from "lucide-react";
import { LINKS } from "@/lib/links";
import { HeroBackground } from "./HeroBackground";
import { Reveal } from "./motion";

export function FinalCta() {
  return (
    <section className="relative overflow-hidden" id="start">
      <HeroBackground />
      <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-white to-transparent" aria-hidden />
      <Reveal className="container-page relative py-28 text-center sm:py-36">
        <h2 className="display mx-auto max-w-[16ch] text-[clamp(2rem,1.1rem+3.4vw,3.75rem)] text-ink">
          Know what to restock before you run out.
        </h2>
        <p className="mx-auto mt-5 max-w-md text-[1.0625rem] leading-[1.6] text-muted">
          Set up your first 20 products today. No POS or wallet needed.
        </p>
        <div className="mt-9 flex flex-col items-stretch justify-center gap-3 min-[420px]:flex-row min-[420px]:items-center">
          <a href={LINKS.getStarted} className="btn btn-primary min-w-[160px]">
            Get Started
            <ArrowRight size={17} strokeWidth={2} />
          </a>
          <a href={LINKS.demo} className="btn btn-dark min-w-[160px]">
            View Demo
          </a>
        </div>
      </Reveal>
    </section>
  );
}
