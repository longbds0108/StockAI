import { ArrowRight, Check, Landmark, Lock, PenLine, Store, Truck, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { SectionHeader } from "./SectionHeader";
import { Reveal } from "./motion";

const LIMITS = [
  { label: "Per order", used: 1, cap: 2 },
  { label: "Today (UTC)", used: 1, cap: 4 },
  { label: "30-day period", used: 1, cap: 8 },
  { label: "Locked in escrow", used: 1, cap: 4 },
];

const ESCROW = ["Authorized", "Funded", "Shipped", "Settled"];

export function Infrastructure() {
  return (
    <section className="section container-page" id="infrastructure">
      <Reveal>
      <SectionHeader
        title="Arc & Circle Infrastructure"
        subtitle="A separate demo of agent purchasing with on-chain limits and escrow. Runs on Arc Testnet with test USDC, never real money."
      />
      </Reveal>

      <div className="mt-14 grid gap-4 lg:mt-16 lg:grid-cols-12 lg:gap-5">
        {/* Vault flow */}
        <Reveal className="flex lg:col-span-7">
        <article className="card-quiet w-full overflow-hidden">
          <div className="flex items-start justify-between gap-4 p-6 pb-0 sm:p-7 sm:pb-0">
            <div>
              <h3 className="text-[1.25rem] font-[620] tracking-[-0.025em]">A vault per store</h3>
              <p className="mt-2 text-[15px] leading-[1.55] text-muted">
                The owner signs each exact order. The agent wallet can only fund what was signed.
              </p>
            </div>
            <span className="shrink-0 rounded-md bg-white px-2 py-1 text-[11px] font-[550] text-ink/70 ring-1 ring-line">
              Arc Testnet
            </span>
          </div>

          <div className="px-4 pt-7 pb-5 sm:px-7 sm:pb-7">
            <div className="rounded-2xl border border-line-soft bg-white p-4 sm:p-5">
              <div className="grid grid-cols-[1fr_auto_1.25fr_auto_1fr] items-center gap-1.5 sm:gap-3">
                <Actor icon={<PenLine size={16} />} title="Owner" note="Signs order" />
                <ArrowRight size={15} className="text-primary-soft" aria-hidden />
                <div className="rounded-xl bg-blush px-2 py-3 text-center ring-1 ring-primary-soft/60 sm:px-3">
                  <span className="mx-auto inline-flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-white">
                    <Landmark size={17} />
                  </span>
                  <div className="mt-2 text-[12px] font-[620] text-ink sm:text-[13px]">MerchantVault</div>
                  <div className="text-[10.5px] text-primary-deep/80">Escrow + limits</div>
                </div>
                <ArrowRight size={15} className="text-primary-soft" aria-hidden />
                <Actor icon={<Store size={16} />} title="Supplier" note="Paid on receipt" />
              </div>

              <div className="mx-auto mt-3 flex w-fit items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-[11.5px] text-muted">
                <Zap size={13} className="text-primary" />
                <span>
                  <span className="font-[600] text-ink">Circle agent wallet</span> · can only call fundOrder
                </span>
              </div>

              <ol className="mt-5 grid grid-cols-4 gap-1.5 border-t border-line-soft pt-4">
                {ESCROW.map((s, i) => (
                  <li key={s} className="text-center">
                    <span
                      className={`mx-auto mb-1.5 block h-1.5 rounded-full ${
                        i < 3 ? "bg-primary" : "bg-glow"
                      }`}
                    />
                    <span className={`text-[10.5px] sm:text-[11.5px] ${i < 3 ? "text-ink/85" : "text-muted"}`}>{s}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </article>
        </Reveal>

        {/* Limits */}
        <Reveal delay={140} className="flex lg:col-span-5">
        <article className="card-quiet w-full overflow-hidden">
          <div className="p-6 pb-0 sm:p-7 sm:pb-0">
            <h3 className="text-[1.25rem] font-[620] tracking-[-0.025em]">Hard limits, on-chain</h3>
            <p className="mt-2 text-[15px] leading-[1.55] text-muted">
              Caps are enforced by the contract, not by the app.
            </p>
          </div>
          <div className="px-4 pt-7 pb-5 sm:px-6 sm:pb-7">
            <div className="rounded-2xl border border-line-soft bg-white p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-[600]">Spending limits</span>
                <span className="text-[11px] text-muted">test USDC</span>
              </div>
              <ul className="mt-4 space-y-3.5">
                {LIMITS.map((l) => (
                  <li key={l.label}>
                    <div className="flex justify-between text-[12px]">
                      <span className="text-ink/80">{l.label}</span>
                      <span className="tabular-nums text-muted">
                        {l.used} / {l.cap}
                      </span>
                    </div>
                    <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-surface">
                      <span
                        className="block h-full rounded-full bg-gradient-to-r from-primary-soft to-primary"
                        style={{ width: `${(l.used / l.cap) * 100}%` }}
                      />
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-5 grid grid-cols-2 gap-2 text-[11.5px]">
                <Guard icon={<Lock size={13} />} text="Freeze new orders" />
                <Guard icon={<Truck size={13} />} text="Refund if unshipped" />
              </div>
            </div>
          </div>
        </article>
        </Reveal>
      </div>

      <ul className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[13px] text-muted">
        {["Testnet only", "Separate from the store workflow", "Every order verifiable on the explorer"].map((t) => (
          <li key={t} className="inline-flex items-center gap-1.5">
            <Check size={14} className="text-primary" strokeWidth={2.4} />
            {t}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Actor({ icon, title, note }: { icon: ReactNode; title: string; note: string }) {
  return (
    <div className="text-center">
      <span className="mx-auto inline-flex h-9 w-9 items-center justify-center rounded-lg bg-surface text-ink/75 ring-1 ring-line-soft">
        {icon}
      </span>
      <div className="mt-2 text-[12px] font-[600] text-ink sm:text-[13px]">{title}</div>
      <div className="text-[10.5px] text-muted">{note}</div>
    </div>
  );
}

function Guard({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <span className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-surface text-ink/80 ring-1 ring-line-soft">
      <span className="text-primary">{icon}</span>
      {text}
    </span>
  );
}
