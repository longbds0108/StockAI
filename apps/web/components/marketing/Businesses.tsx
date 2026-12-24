import { Reveal } from "./motion";
import { Coffee, Home, PenLine, Pill, ShoppingBasket, Sparkles } from "lucide-react";

const STORES = [
  { label: "Mini-marts", icon: ShoppingBasket },
  { label: "Pharmacies", icon: Pill },
  { label: "Cafés", icon: Coffee },
  { label: "Beauty shops", icon: Sparkles },
  { label: "Stationery", icon: PenLine },
  { label: "Home goods", icon: Home },
];

export function Businesses() {
  return (
    <section className="container-page relative pt-16 pb-6 sm:pt-24">
      <p className="text-center text-[1.0625rem] text-ink/80 sm:text-xl">Built for everyday businesses</p>
      <p className="mt-2 text-center text-[15px] text-muted">
        No POS, no sales history and no supplier API required.
      </p>
      <ul className="mx-auto mt-8 grid max-w-6xl grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
        {STORES.map(({ label, icon: Icon }) => (
          <Reveal
            as="li"
            key={label}
            className="group flex h-[72px] items-center justify-center gap-2.5 rounded-2xl border border-line-soft bg-white px-3 text-[14px] font-[520] text-ink/75 transition-colors hover:border-glow hover:text-ink sm:h-20 sm:text-[15px]"
          >
            <Icon size={19} strokeWidth={1.8} className="shrink-0 text-subtle transition-colors group-hover:text-primary" />
            <span className="truncate">{label}</span>
          </Reveal>
        ))}
      </ul>
    </section>
  );
}
