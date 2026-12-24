import type { CSSProperties } from "react";
import { ArrowRight, Play } from "lucide-react";
import { LINKS } from "@/lib/links";
import { InsightTicker } from "./InsightTicker";

const delay = (ms: number) => ({ "--rise-delay": `${ms}ms` }) as CSSProperties;

export function Hero() {
  return (
    <section className="container-page relative pt-10 pb-14 text-center sm:pt-16 sm:pb-20" id="product">
      <div className="rise mb-7 flex justify-center sm:mb-8" style={delay(0)}>
        <InsightTicker />
      </div>
      <h1
        className="display rise mx-auto max-w-[17ch] text-[clamp(2.25rem,1.2rem+4.6vw,4.5rem)] text-ink sm:max-w-none"
        style={delay(80)}
      >
        <span className="block">
          Smarter Inventory<span className="dot-accent">.</span>
        </span>
        <span className="block">
          Better Business Decisions<span className="dot-accent">.</span>
        </span>
      </h1>

      <p
        className="rise mx-auto mt-6 max-w-[36rem] text-[1.0625rem] leading-[1.6] text-muted sm:mt-7 sm:text-lg"
        style={delay(180)}
      >
        Predict demand, manage inventory, and simplify purchasing with one intelligent workspace.
      </p>

      <div
        className="rise mt-9 flex flex-col items-stretch justify-center gap-3 min-[420px]:flex-row min-[420px]:items-center"
        style={delay(280)}
      >
        <a href={LINKS.getStarted} className="btn btn-primary min-w-[160px]">
          Get Started
          <ArrowRight size={17} strokeWidth={2} />
        </a>
        <a href={LINKS.demo} className="btn btn-dark min-w-[160px]">
          <Play size={15} strokeWidth={2.2} className="fill-white" />
          View Demo
        </a>
      </div>
    </section>
  );
}
