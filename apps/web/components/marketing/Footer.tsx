import { Logo } from "./Logo";

const COLUMNS = [
  {
    title: "Product",
    links: [
      { label: "Features", href: "#features" },
      { label: "How It Works", href: "#how-it-works" },
      { label: "Infrastructure", href: "#infrastructure" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Arc Docs", href: "https://docs.arc.io/" },
      { label: "Circle Developer Docs", href: "https://developers.circle.com/" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy", href: "#" },
      { label: "Terms", href: "#" },
    ],
  },
];

export function Footer() {
  return (
    <footer className="border-t border-line-soft">
      <div className="container-page grid gap-10 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-[14px] leading-[1.6] text-muted">
            AI inventory and purchasing for small stores.
          </p>
        </div>
        {COLUMNS.map((col) => (
          <div key={col.title}>
            <h3 className="text-[13px] font-[600] text-ink">{col.title}</h3>
            <ul className="mt-4 space-y-3">
              {col.links.map((l) => {
                const external = l.href.startsWith("http");
                return (
                  <li key={l.label}>
                    <a
                      href={l.href}
                      className="text-[14px] text-muted transition-colors hover:text-ink"
                      {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
                    >
                      {l.label}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="container-page flex flex-col gap-2 border-t border-line-soft py-6 text-[13px] text-subtle sm:flex-row sm:justify-between">
        <span>© 2026 StockAI</span>
        <span>The Arc demo runs on testnet only. Test USDC has no real value.</span>
      </div>
    </footer>
  );
}
