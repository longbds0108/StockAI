import { ClipboardCheck, PackagePlus, ScanLine, Sparkles } from "lucide-react";
import { SectionHeader } from "./SectionHeader";
import { Reveal } from "./motion";

const STEPS = [
  {
    icon: PackagePlus,
    title: "Add your products",
    text: "Start with 20 fast-moving items by hand, CSV or barcode.",
  },
  {
    icon: ScanLine,
    title: "Count your shelves",
    text: "A quick daily count is enough. No POS needed.",
  },
  {
    icon: Sparkles,
    title: "Get reorder suggestions",
    text: "See what to buy, how much, and why.",
  },
  {
    icon: ClipboardCheck,
    title: "Approve and receive",
    text: "Send the order on Zalo, then record what arrives.",
  },
];

export function HowItWorks() {
  return (
    <section className="section container-page" id="how-it-works">
      <Reveal>
      <SectionHeader title="How It Works" subtitle="Up and running in an afternoon." />
      </Reveal>

      <ol className="relative mt-14 grid gap-4 sm:grid-cols-2 lg:mt-16 lg:grid-cols-4 lg:gap-5">
        <span
          className="absolute top-[52px] right-[12%] left-[12%] hidden h-px bg-gradient-to-r from-glow via-primary-soft to-glow lg:block"
          aria-hidden
        />
        {STEPS.map(({ icon: Icon, title, text }, i) => (
          <Reveal as="li" key={title} delay={i * 110} className="flex">
          <div className="card-quiet relative w-full p-6 sm:p-7">
            <div className="flex items-center justify-between">
              <span
                className={`relative inline-flex h-12 w-12 items-center justify-center rounded-2xl ${
                  i === 2 ? "bg-primary text-white shadow-[0_10px_24px_-10px_rgb(244_81_44/0.8)]" : "bg-white text-primary ring-1 ring-line-soft"
                }`}
              >
                <Icon size={21} strokeWidth={1.8} />
              </span>
              <span className="text-[13px] font-[600] tabular-nums text-subtle">0{i + 1}</span>
            </div>
            <h3 className="mt-6 text-[1.125rem] font-[620] tracking-[-0.02em] text-ink">{title}</h3>
            <p className="mt-2 text-[15px] leading-[1.55] text-muted">{text}</p>
          </div>
          </Reveal>
        ))}
      </ol>
    </section>
  );
}
