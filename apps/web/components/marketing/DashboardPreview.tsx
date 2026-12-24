import type { CSSProperties, ReactNode } from "react";
import {
  Bell,
  Boxes,
  CalendarDays,
  ClipboardList,
  HeartPulse,
  MoreHorizontal,
  Search,
  Sparkles,
  Wallet,
} from "lucide-react";
import { LogoMark } from "./Logo";
import { CountUp } from "./motion";

/* All figures below are synthetic sample data for the preview. */

const TABS = ["Overview", "Inventory", "Orders", "Suppliers", "Forecasts", "Agent"];

export function DashboardPreview() {
  return (
    <div className="dash-frame rise" style={{ "--rise-delay": "320ms" } as CSSProperties}>
      <div className="dash-app">
        <TopBar />
        <div className="relative max-h-[1240px] overflow-hidden bg-[#fcfcfd] p-2.5 sm:max-h-none sm:p-3.5">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4 lg:grid-cols-12">
            <KpiHealth />
            <KpiValue />
            <KpiProducts />
            <KpiOrders />
            <DistributionCard />
            <ForecastCard />
            <RestockCard />
            <LowStockCard />
            <QuotesCard />
            <ReceiptsCard />
          </div>
        </div>
      </div>
      <div className="dash-fade" />
    </div>
  );
}

/* ---------------- Top bar ---------------- */

function TopBar() {
  return (
    <div className="flex h-14 items-center gap-4 border-b border-line-soft px-3.5 sm:h-[60px] sm:px-5">
      <div className="flex items-center gap-2">
        <LogoMark size="sm" />
        <span className="text-[15px] font-[650] tracking-[-0.03em]">StockAI</span>
      </div>
      <nav className="ml-4 hidden h-full items-stretch gap-6 lg:flex" aria-label="Dashboard preview tabs">
        {TABS.map((t, i) => (
          <span
            key={t}
            className={`flex items-center border-b-2 text-[13px] ${
              i === 0 ? "border-primary font-[550] text-primary" : "border-transparent text-muted"
            }`}
          >
            {t}
          </span>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
        <span className="hidden text-[11px] font-[500] text-subtle sm:inline">Sample data</span>
        <IconChip>
          <Search size={14} />
        </IconChip>
        <IconChip>
          <Bell size={14} />
          <span className="absolute top-[7px] right-[8px] h-1.5 w-1.5 rounded-full bg-primary" />
        </IconChip>
        <span className="hidden h-8 items-center gap-1.5 rounded-lg border border-line-soft px-2.5 text-[12px] text-ink/80 sm:inline-flex">
          <CalendarDays size={13} className="text-muted" />
          Thu, 24 Dec
        </span>
        <span className="ml-1 inline-flex h-8 w-8 items-center justify-center rounded-full bg-blush text-[11px] font-[650] text-primary-deep ring-2 ring-white">
          MA
        </span>
      </div>
    </div>
  );
}

function IconChip({ children }: { children: ReactNode }) {
  return (
    <span className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted">
      {children}
    </span>
  );
}

/* ---------------- Card shell ---------------- */

function Card({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={`dash-card p-3.5 sm:p-4 ${className}`}>{children}</div>;
}

function CardHead({ icon, title, right }: { icon?: ReactNode; title?: string; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="flex items-center gap-2">
        {icon && (
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-surface text-ink/70 ring-1 ring-line-soft">
            {icon}
          </span>
        )}
        {title && <span className="text-[12.5px] font-[500] text-ink/80">{title}</span>}
      </div>
      {right ?? <MoreHorizontal size={15} className="text-subtle" />}
    </div>
  );
}

/* ---------------- KPI cards ---------------- */

function Kpi({
  icon,
  label,
  value,
  note,
  visual,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  note: ReactNode;
  visual: ReactNode;
}) {
  return (
    <Card className="col-span-1 lg:col-span-2">
      <CardHead icon={icon} />
      <div className="mt-4 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11.5px] text-muted">{label}</div>
          <div className="mt-1 truncate text-[18px] font-[620] tracking-[-0.03em] text-ink min-[420px]:text-[20px] sm:text-[22px]">
            {value}
          </div>
        </div>
        <div className="shrink-0">{visual}</div>
      </div>
      <div className="mt-2 text-[11px] text-muted">{note}</div>
    </Card>
  );
}

function KpiHealth() {
  const pct = 86;
  const r = 13;
  const c = 2 * Math.PI * r;
  return (
    <Kpi
      icon={<HeartPulse size={14} />}
      label="Inventory Health"
      value={
        <>
          <CountUp to={pct} />
          <span className="text-[14px] font-[500] text-subtle">/100</span>
        </>
      }
      note={<span>Counts up to date</span>}
      visual={
        <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden>
          <circle cx="17" cy="17" r={r} fill="none" stroke="#ffe3da" strokeWidth="4" />
          <circle
            cx="17"
            cy="17"
            r={r}
            fill="none"
            stroke="#f4512c"
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={`${(c * pct) / 100} ${c}`}
            transform="rotate(-90 17 17)"
          />
        </svg>
      }
    />
  );
}

function KpiValue() {
  const bars = [10, 14, 12, 18, 22];
  const fills = ["#ffc4b5", "#ff9c83", "#ffc4b5", "#ff9c83", "#f4512c"];
  return (
    <Kpi
      icon={<Wallet size={14} />}
      label="Inventory Value"
      value={<CountUp to={182.4} decimals={1} prefix="₫" suffix="M" />}
      note={<span>At cost price</span>}
      visual={
        <svg width="34" height="26" viewBox="0 0 34 26" aria-hidden>
          {bars.map((h, i) => (
            <rect
              key={i}
              x={i * 7}
              y={26 - h}
              width="4.5"
              height={h}
              rx="1.5"
              fill={fills[i]}
              className="grow-bar"
              style={{ "--grow-delay": `${500 + i * 70}ms` } as CSSProperties}
            />
          ))}
        </svg>
      }
    />
  );
}

function KpiProducts() {
  const cells = [1, 1, 1, 1, 1, 1, 2, 1, 1, 3, 2, 1];
  const color = ["", "#ff9c83", "#c23a19", "#ffc4b5"];
  return (
    <Kpi
      icon={<Boxes size={14} />}
      label="Total Products"
      value={<CountUp to={248} />}
      note={<span>Active SKUs</span>}
      visual={
        <div className="grid grid-cols-4 gap-[3px]" aria-hidden>
          {cells.map((v, i) => (
            <span key={i} className="h-[6px] w-[6px] rounded-[2px]" style={{ background: color[v] }} />
          ))}
        </div>
      }
    />
  );
}

function KpiOrders() {
  return (
    <Kpi
      icon={<ClipboardList size={14} />}
      label="Purchase Orders"
      value={<CountUp to={12} duration={900} />}
      note={
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" />3 need approval
        </span>
      }
      visual={
        <div className="flex flex-col items-end gap-[3px]" aria-hidden>
          <span className="h-[4px] w-[22px] rounded-full bg-primary" />
          <span className="h-[4px] w-[16px] rounded-full bg-primary-soft" />
          <span className="h-[4px] w-[19px] rounded-full bg-glow" />
          <span className="h-[4px] w-[11px] rounded-full bg-primary-soft" />
        </div>
      }
    />
  );
}

/* ---------------- Demand forecast ---------------- */

const ACTUAL = [11, 13, 10, 14, 12, 15, 17, 12, 11, 14, 13, 16, 18, 13];
const FORECAST = [13, 12, 14, 13, 15, 17, 16, 14]; // starts at today (last actual)
const DAYS = ["10", "", "12", "", "14", "", "16", "", "18", "", "20", "", "22", "", "24", "", "26", "", "28", "", "30"];

function ForecastCard() {
  const W = 360;
  const H = 168;
  const padL = 22;
  const padR = 6;
  const padT = 10;
  const padB = 20;
  const total = ACTUAL.length + FORECAST.length - 1;
  const maxY = 20;
  const x = (i: number) => padL + (i * (W - padL - padR)) / (total - 1);
  const y = (v: number) => padT + (1 - v / maxY) * (H - padT - padB);

  const actualPts = ACTUAL.map((v, i) => [x(i), y(v)] as const);
  const fcPts = FORECAST.map((v, i) => [x(i + ACTUAL.length - 1), y(v)] as const);
  const line = (pts: readonly (readonly [number, number])[]) =>
    pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const area = `${line(actualPts)} L${x(ACTUAL.length - 1).toFixed(1)} ${y(0)} L${x(0)} ${y(0)} Z`;
  const fcArea = `${line(fcPts)} L${x(total - 1).toFixed(1)} ${y(0)} L${x(ACTUAL.length - 1).toFixed(1)} ${y(0)} Z`;
  const todayX = x(ACTUAL.length - 1);
  const todayY = y(ACTUAL[ACTUAL.length - 1]);

  return (
    <Card className="order-2 col-span-2 flex flex-col md:col-span-2 lg:order-none lg:col-span-4">
      <CardHead
        title="Demand Forecast"
        right={
          <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10.5px] font-[500] text-muted ring-1 ring-line-soft">
            Estimated
          </span>
        }
      />
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <div className="text-[22px] font-[620] tracking-[-0.03em]">
            <CountUp to={101} /> <span className="text-[13px] font-[500] text-muted">units / next 7 days</span>
          </div>
          <div className="text-[11.5px] text-muted">Coca-Cola 330ml</div>
        </div>
        <div className="flex items-center gap-3 text-[10.5px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-3 rounded bg-primary" />
            Actual
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t-2 border-dashed border-primary-deep" />
            Forecast
          </span>
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label="Daily units sold and 7 day forecast">
        <defs>
          <linearGradient id="fc-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#f4512c" stopOpacity="0.2" />
            <stop offset="1" stopColor="#f4512c" stopOpacity="0" />
          </linearGradient>
          <pattern id="fc-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="5" stroke="#ff9c83" strokeWidth="1.2" strokeOpacity="0.35" />
          </pattern>
        </defs>
        {[0, 5, 10, 15, 20].map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="#eef0f3" strokeWidth="1" />
            <text x={padL - 6} y={y(v) + 3} textAnchor="end" fontSize="8" fill="#98a2b3">
              {v}
            </text>
          </g>
        ))}
        <path d={area} fill="url(#fc-area)" />
        <path d={fcArea} fill="url(#fc-hatch)" />
        <path d={line(actualPts)} fill="none" stroke="#f4512c" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" className="draw-line" />
        <path d={line(fcPts)} fill="none" stroke="#c23a19" strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" />
        <line x1={todayX} x2={todayX} y1={padT} y2={y(0)} stroke="#98a2b3" strokeDasharray="2 3" />
        <circle cx={todayX} cy={todayY} r="4" fill="#fff" stroke="#f4512c" strokeWidth="2" />
        <g transform={`translate(${todayX - 74} ${padT + 2})`}>
          <rect width="66" height="30" rx="6" fill="#fff" stroke="#eef0f3" />
          <text x="8" y="12" fontSize="8" fill="#667085">
            Today
          </text>
          <text x="8" y="24" fontSize="9.5" fontWeight="600" fill="#101828">
            13 units sold
          </text>
        </g>
        {DAYS.map((d, i) =>
          d ? (
            <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="8" fill="#98a2b3">
              {d}
            </text>
          ) : null,
        )}
      </svg>
      <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line-soft pt-3">
        {[
          ["Avg / day", "13.5"],
          ["Stock covers", "1.3 days"],
          ["Next delivery", "Fri"],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-[10.5px] text-muted">{k}</dt>
            <dd className="mt-0.5 text-[13px] font-[600] text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/* ---------------- AI restock recommendations ---------------- */

const RESTOCK = [
  { name: "Coca-Cola 330ml", stock: 18, rop: 36, qty: 60, pack: "5 packs of 12", urgent: true },
  { name: "Fresh Milk 1L", stock: 9, rop: 20, qty: 24, pack: "2 crates of 12", urgent: true },
  { name: "Mineral Water 500ml", stock: 40, rop: 48, qty: 48, pack: "2 packs of 24" },
  { name: "Instant Noodles", stock: 22, rop: 30, qty: 30, pack: "1 carton of 30" },
];

function RestockCard() {
  return (
    <Card className="order-1 col-span-2 md:col-span-2 lg:order-none lg:col-span-4">
      <CardHead
        icon={<Sparkles size={14} className="text-primary" />}
        title="AI Restock Recommendations"
        right={
          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-primary pulse-dot" />
            Analyzing
          </span>
        }
      />
      <ul className="relative mt-3 divide-y divide-line-soft">
        <span className="ai-sweep" aria-hidden />
        {RESTOCK.map((r, i) => (
          <li
            key={r.name}
            className="row-in relative flex items-center gap-3 py-2.5"
            style={{ "--row": i } as CSSProperties}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${r.urgent ? "bg-primary pulse-dot" : "bg-primary-soft"}`}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-[550] text-ink">{r.name}</div>
              <div className="text-[10.5px] text-muted">
                Stock {r.stock} · Reorder at {r.rop}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[12.5px] font-[600] text-ink">+{r.qty}</div>
              <div className="text-[10px] text-muted">{r.pack}</div>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex items-center justify-between gap-2 rounded-xl bg-blush px-3 py-2.5">
        <div>
          <div className="text-[10.5px] text-primary-deep/80">Estimated total</div>
          <div className="text-[13px] font-[620] text-ink">₫1,545,000</div>
        </div>
        <span className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-[11.5px] font-[550] text-white">
          Review order
        </span>
      </div>
    </Card>
  );
}

/* ---------------- Inventory distribution ---------------- */

const STATUS = [
  { label: "Healthy", count: 159, color: "#f4512c" },
  { label: "Low stock", count: 55, color: "#c23a19" },
  { label: "Overstock", count: 34, color: "#ffc4b5" },
];
const CATEGORIES = [
  { label: "Beverages", pct: 38 },
  { label: "Dairy", pct: 21 },
  { label: "Snacks", pct: 18 },
  { label: "Household", pct: 13 },
  { label: "Other", pct: 10 },
];

function DistributionCard() {
  const total = STATUS.reduce((s, x) => s + x.count, 0);
  const r = 54;
  const c = 2 * Math.PI * r;
  const gap = 5;
  const arcs = STATUS.map((s, i) => {
    const before = STATUS.slice(0, i).reduce((sum, x) => sum + (x.count / total) * c, 0);
    return { ...s, len: (s.count / total) * c - gap, offset: before };
  });

  return (
    <Card className="order-3 col-span-2 md:col-span-2 lg:order-none lg:col-span-4 lg:row-span-2">
      <CardHead title="Inventory Distribution" />
      <div className="mt-1 text-[11.5px] text-muted">By stock status</div>

      <div className="mt-3 flex items-center gap-5 lg:flex-col lg:gap-4">
        <div className="relative shrink-0">
          <svg viewBox="0 0 140 140" className="h-[132px] w-[132px] lg:h-[176px] lg:w-[176px]" aria-hidden>
            <circle cx="70" cy="70" r={r + 13} fill="none" stroke="#f2f4f7" strokeDasharray="1.5 4" />
            {arcs.map((a) => (
              <circle
                key={a.label}
                cx="70"
                cy="70"
                r={r}
                fill="none"
                stroke={a.color}
                strokeWidth="16"
                strokeDasharray={`${a.len} ${c - a.len}`}
                strokeDashoffset={-a.offset}
                transform="rotate(-90 70 70)"
              />
            ))}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-[22px] font-[640] tracking-[-0.03em] lg:text-[26px]">
              <CountUp to={total} />
            </span>
            <span className="text-[10.5px] text-muted">SKUs</span>
          </div>
        </div>

        <ul className="w-full space-y-2">
          {STATUS.map((s) => (
            <li key={s.label} className="flex items-center justify-between text-[12px]">
              <span className="inline-flex items-center gap-2 text-ink/80">
                <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="tabular-nums text-muted">
                {s.count} <span className="text-subtle">· {Math.round((s.count / total) * 100)}%</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-5 hidden border-t border-line-soft pt-4 sm:block">
        <div className="mb-3 text-[11.5px] text-muted">Value by category</div>
        <ul className="space-y-2.5">
          {CATEGORIES.map((cat, i) => (
            <li key={cat.label} className="grid grid-cols-[72px_1fr_30px] items-center gap-2 text-[11px]">
              <span className="text-ink/75">{cat.label}</span>
              <span className="h-2 overflow-hidden rounded-full bg-surface">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${(cat.pct / 38) * 100}%`,
                    background: i === 0 ? "#f4512c" : i < 3 ? "#ff9c83" : "#ffc4b5",
                  }}
                />
              </span>
              <span className="text-right tabular-nums text-muted">{cat.pct}%</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

/* ---------------- Lower row (fades out) ---------------- */

function LowStockCard() {
  const rows = [
    ["Eggs (10)", "2 days left"],
    ["Bread loaf", "1 day left"],
    ["Yogurt cup", "3 days left"],
  ];
  return (
    <Card className="order-4 col-span-2 lg:order-none lg:col-span-4">
      <CardHead title="Low Stock Alerts" />
      <ul className="mt-3 space-y-2">
        {rows.map(([n, d]) => (
          <li key={n} className="flex items-center justify-between text-[12px]">
            <span className="text-ink/80">{n}</span>
            <span className="rounded-md bg-blush px-1.5 py-0.5 text-[10.5px] font-[500] text-primary-deep">{d}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function QuotesCard() {
  const rows = [
    ["Supplier A", "1 day", "₫480,000", true],
    ["Supplier B", "3 days", "₫455,000", false],
  ] as const;
  return (
    <Card className="order-4 col-span-2 hidden md:block lg:order-none lg:col-span-4">
      <CardHead title="Supplier Quotes" />
      <ul className="mt-3 space-y-2">
        {rows.map(([n, d, p, best]) => (
          <li key={n} className="flex items-center justify-between text-[12px]">
            <span className="text-ink/80">{n}</span>
            <span className="text-muted">{d}</span>
            <span className={best ? "font-[600] text-primary" : "text-ink/80"}>{p}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ReceiptsCard() {
  return (
    <Card className="order-4 hidden lg:order-none lg:col-span-4 lg:block">
      <CardHead title="Recent Receipts" />
      <ul className="mt-3 space-y-2 text-[12px]">
        <li className="flex justify-between">
          <span className="text-ink/80">PO-1042 · Coca-Cola</span>
          <span className="text-muted">48 / 60</span>
        </li>
        <li className="flex justify-between">
          <span className="text-ink/80">PO-1039 · Fresh Milk</span>
          <span className="text-muted">24 / 24</span>
        </li>
      </ul>
    </Card>
  );
}

/* ---------------- Floating callouts (desktop wide only) ---------------- */

export function DashboardCallouts() {
  return (
    <>
      <div
        className="callout-in pointer-events-none absolute bottom-[3%] left-[-16px] z-10 hidden w-[264px] min-[1360px]:block"
        style={{ "--callout-delay": "1300ms" } as CSSProperties}
        aria-hidden
      >
        <div className="floaty rounded-2xl border border-line-soft bg-white/95 p-4 shadow-[0_2px_4px_rgb(16_24_40/0.04),0_24px_48px_-16px_rgb(16_24_40/0.22),0_30px_60px_-30px_rgb(244_81_44/0.5)] backdrop-blur">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-white">
              <Sparkles size={14} />
            </span>
            <span className="text-[12px] font-[600] text-ink">StockAI Agent</span>
            <span className="ml-auto text-[10.5px] text-subtle">now</span>
          </div>
          <p className="mt-3 text-[13px] leading-[1.45] text-ink">
            Fresh Milk 1L runs out in <span className="font-[650] text-primary">2 days</span>.
          </p>
          <p className="mt-0.5 text-[12px] text-muted">Draft order ready · 24 units</p>
          <div className="mt-3 flex gap-2">
            <span className="inline-flex h-8 flex-1 items-center justify-center rounded-lg bg-primary text-[12px] font-[550] text-white">
              Review
            </span>
            <span className="inline-flex h-8 flex-1 items-center justify-center rounded-lg text-[12px] font-[550] text-ink ring-1 ring-line">
              Later
            </span>
          </div>
        </div>
      </div>

      <div
        className="callout-in pointer-events-none absolute top-[-3%] right-[-16px] z-10 hidden w-[236px] min-[1360px]:block"
        style={{ "--callout-delay": "1700ms" } as CSSProperties}
        aria-hidden
      >
        <div
          className="floaty flex items-start gap-3 rounded-2xl border border-line-soft bg-white/95 p-3.5 shadow-[0_2px_4px_rgb(16_24_40/0.04),0_24px_48px_-16px_rgb(16_24_40/0.22)] backdrop-blur"
          style={{ "--float-delay": "-3s" } as CSSProperties}
        >
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blush text-primary">
            <ClipboardList size={15} />
          </span>
          <div className="min-w-0">
            <div className="text-[12.5px] font-[600] text-ink">Supplier A confirmed</div>
            <div className="mt-0.5 text-[11.5px] text-muted">PO-1039 · delivery Friday</div>
          </div>
        </div>
      </div>
    </>
  );
}
