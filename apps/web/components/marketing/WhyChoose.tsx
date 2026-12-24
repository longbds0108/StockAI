import { Copy, Link2, Minus, Plus, ScanBarcode } from "lucide-react";
import type { ReactNode } from "react";
import { SectionHeader } from "./SectionHeader";
import { Reveal } from "./motion";

export function WhyChoose() {
  return (
    <section className="section container-page" id="features">
      <Reveal>
      <SectionHeader
        title="Why Businesses Choose StockAI"
        subtitle="Clear answers on what to buy, built around how small stores already work."
      />
      </Reveal>
      <div className="mt-14 grid gap-4 md:grid-cols-2 lg:mt-16 lg:grid-cols-3 lg:gap-5">
        <FeatureCard
          delay={0}
          title="Works without a POS"
          text="Count, scan or import. A few minutes a day keeps stock accurate."
          visual={<QuickCountVisual />}
        />
        <FeatureCard
          delay={120}
          title="Explainable reorder suggestions"
          text="Every suggestion shows the numbers behind it, rounded to real pack sizes."
          visual={<ReorderMathVisual />}
        />
        <FeatureCard
          delay={240}
          title="Suppliers stay on Zalo"
          text="Send a ready-to-copy order message or a simple link. No app for suppliers."
          visual={<ZaloVisual />}
          className="md:col-span-2 lg:col-span-1"
        />
      </div>
    </section>
  );
}

export function FeatureCard({
  title,
  text,
  visual,
  className = "",
  delay = 0,
}: {
  title: string;
  text: string;
  visual: ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <Reveal delay={delay} className={`flex ${className}`}>
    <article className="card-quiet flex w-full flex-col overflow-hidden">
      <div className="p-6 pb-0 sm:p-7 sm:pb-0">
        <h3 className="text-[1.25rem] font-[620] tracking-[-0.025em] text-ink">{title}</h3>
        <p className="mt-2 text-[15px] leading-[1.55] text-muted">{text}</p>
      </div>
      <div className="mt-auto px-5 pt-7 pb-5 sm:px-6 sm:pb-6">{visual}</div>
    </article>
    </Reveal>
  );
}

/* ---------- visuals ---------- */

function MiniPanel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl border border-line-soft bg-white p-4 shadow-[0_1px_2px_rgb(16_24_40/0.04),0_12px_28px_-18px_rgb(16_24_40/0.18)] ${className}`}
    >
      {children}
    </div>
  );
}

function QuickCountVisual() {
  const rows = [
    { name: "Coca-Cola 330ml", qty: 18, changed: true },
    { name: "Fresh Milk 1L", qty: 9 },
    { name: "Instant Noodles", qty: 22 },
  ];
  return (
    <MiniPanel>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-[550] text-ink">Today&apos;s count</span>
        <span className="text-[11px] text-muted">3 of 20</span>
      </div>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2">
            <span className="truncate text-[12.5px] text-ink/85">{r.name}</span>
            <span className="flex items-center gap-1.5">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-white text-muted ring-1 ring-line-soft">
                <Minus size={12} />
              </span>
              <span
                className={`w-7 text-center text-[13px] font-[600] tabular-nums ${r.changed ? "text-primary" : "text-ink"}`}
              >
                {r.qty}
              </span>
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-white text-muted ring-1 ring-line-soft">
                <Plus size={12} />
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex h-10 items-center justify-center gap-2 rounded-xl border border-dashed border-primary-soft bg-blush text-[12.5px] font-[550] text-primary-deep">
        <ScanBarcode size={16} />
        Scan barcode
      </div>
    </MiniPanel>
  );
}

function ReorderMathVisual() {
  return (
    <MiniPanel>
      <div className="text-[12px] font-[550] text-ink">Coca-Cola 330ml</div>
      <dl className="mt-3 space-y-1.5 text-[12px]">
        {[
          ["On hand", "18 units"],
          ["Demand", "12 / day (estimated)"],
          ["Lead time + safety", "2 days + 12 units"],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted">{k}</dt>
            <dd className="text-ink/85">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex items-center gap-2">
        <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-surface">
          <span className="absolute inset-y-0 left-0 w-[25%] rounded-full bg-primary" />
          <span className="absolute inset-y-[-3px] left-[50%] w-[2px] bg-ink/70" />
        </span>
      </div>
      <div className="mt-1.5 flex justify-between text-[10.5px] text-muted">
        <span>Stock 18</span>
        <span className="pr-[8%]">Reorder point 36</span>
        <span>Target 72</span>
      </div>
      <div className="mt-4 flex items-center justify-between rounded-xl bg-blush px-3 py-2.5">
        <span className="text-[12px] text-primary-deep">Suggested order</span>
        <span className="text-[13.5px] font-[640] text-ink">60 units · 5 packs</span>
      </div>
    </MiniPanel>
  );
}

function ZaloVisual() {
  return (
    <MiniPanel className="space-y-3">
      <div className="ml-auto max-w-[92%] rounded-2xl rounded-br-md bg-[#eef4ff] px-3.5 py-3 text-[12.5px] leading-[1.55] text-ink/85">
        Hello Supplier A, please deliver tomorrow:
        <br />• Coca-Cola 330ml × 5 packs (12)
        <br />• Fresh Milk 1L × 2 crates
        <br />
        PO-1042 · ₫1,248,000 incl. shipping
      </div>
      <div className="grid grid-cols-2 gap-2">
        <span className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-ink text-[12px] font-[550] text-white">
          <Copy size={13} />
          Copy message
        </span>
        <span className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-white text-[12px] font-[550] text-ink ring-1 ring-line">
          <Link2 size={13} />
          Order link
        </span>
      </div>
    </MiniPanel>
  );
}
