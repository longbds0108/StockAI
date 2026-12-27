import type { ReactNode } from "react";
import { Boxes, ClipboardList, Coins, PackageMinus, Sparkles } from "lucide-react";
import { CATEGORIES, COLA, FORECAST, FORECAST_TOTAL, TOMORROW, LOW_STOCK, OPEN_ORDERS, ORDER, ORDERS, PRODUCTS, RECEIPT, SOLD, STOCK_VALUE, SUPPLIER_A, TODAY, WAITING } from "@/lib/landing/sample";
import { getI18n } from "@/lib/i18n/server";
import { landingFormats } from "@/lib/landing/formats";
import { LogoMark } from "./Logo";
import { TiltOnScroll } from "./TiltOnScroll";

const TONE = { approval: "bg-warning-bg text-warning-ink", arriving: "bg-surface text-ink", received: "bg-success-bg text-success-ink" } as const;
const SHADES = ["#c23a19", "#f4512c", "#ff9c83", "#ffc4b5", "#d0d5dd"];

/** A still picture of the overview: nothing in it can be pressed, so nothing in it looks like a button. */
export async function DashboardPreview() {
  const { t } = await getI18n();
  const f = await landingFormats();
  const status = { approval: t("landing.status.approval"), arriving: t("landing.status.arriving", { day: f.weekdayLong(TOMORROW) }), received: t("landing.status.received", { n: RECEIPT.qty }) };
  const days = (n: number) => t("landing.days", { n: f.number(n, { maximumFractionDigits: 1 }) });

  return (
    <section id="product" aria-label={t("landing.dash.label")} className="container-page relative">
      <TiltOnScroll>
        <div className="dash-frame">
          <div className="overflow-hidden rounded-[14px] border border-line-soft bg-[#fcfcfd]">
            <div className="flex h-14 items-center gap-3 border-b border-line-soft bg-white px-4 lg:px-5">
              <LogoMark size="sm" />
              <h2 className="truncate text-[14px] font-semibold lg:text-[16px]">{t("landing.dash.title")}</h2>
              <p className="ml-auto text-right text-[12px] text-muted">
                {f.date(TODAY)}
                <span className="block sm:ml-3 sm:inline">{t("landing.dash.sample")}</span>
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 p-3 md:grid-cols-4 lg:grid-cols-12 lg:p-4">
              <Kpi icon={<Coins size={15} />} label={t("landing.dash.value")} value={f.moneyRound(STOCK_VALUE)} />
              <Kpi icon={<ClipboardList size={15} />} label={t("landing.dash.open")} value={f.number(OPEN_ORDERS)} note={t("landing.dash.openNote", { n: WAITING })} />
              <Kpi icon={<PackageMinus size={15} />} label={t("landing.dash.low")} value={f.number(LOW_STOCK.length)} className="max-md:hidden" />
              <Kpi icon={<Boxes size={15} />} label={t("landing.dash.products")} value={f.number(PRODUCTS)} className="max-md:hidden" />

              <Card className="col-span-2 max-md:hidden lg:col-span-4 lg:row-span-2">
                <h3 className="text-[14px] font-semibold">{t("landing.dash.category")}</h3>
                <Donut centre={f.moneyRound(STOCK_VALUE)} />
                <ul className="mt-4 space-y-2.5 text-[14px]">
                  {CATEGORIES.map((c, i) => (
                    <li key={c.name} className="flex items-center gap-2.5">
                      <span className="h-3 w-3 rounded-[3px]" style={{ background: SHADES[i] }} aria-hidden />
                      <span className="text-muted">{t(c.name)}</span>
                      <span className="ml-auto font-medium tabular-nums">{c.share}%</span>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card className="col-span-2 flex flex-col max-md:hidden lg:col-span-4">
                <h3 className="text-[14px] font-semibold">{t("landing.dash.forecast")}</h3>
                <p className="mt-2 text-[20px] font-semibold tracking-[-0.02em]">
                  {f.number(FORECAST_TOTAL)} <span className="text-[12px] font-normal tracking-normal text-muted">{t("landing.dash.next")}</span>
                </p>
                <p className="text-[12px] text-muted">{t(COLA.item)}</p>
                <SalesChart label={t("landing.dash.chart")} today={t("landing.risk.today")} />
                <p className="flex gap-4 text-[12px] text-muted" aria-hidden>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-4 bg-primary" />
                    {t("landing.dash.sold")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-4 border-t-2 border-dashed border-primary-deep" />
                    {t("landing.dash.expected")}
                  </span>
                </p>
                <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-line-soft pt-3 text-[12px] text-muted">
                  <div>
                    <dt>{t("landing.dash.perDay")}</dt>
                    <dd className="text-[14px] font-semibold text-ink">{f.number(COLA.perDay)}</dd>
                  </div>
                  <div>
                    <dt>{t("landing.dash.covers")}</dt>
                    <dd className="text-[14px] font-semibold text-ink">{days(COLA.daysLeft)}</dd>
                  </div>
                </dl>
              </Card>

              <Card className="col-span-2 flex flex-col md:col-span-4">
                <h3 className="flex items-center gap-2 text-[14px] font-semibold">
                  <Sparkles size={15} className="text-primary-deep" aria-hidden />
                  {t("landing.dash.restock")}
                </h3>
                <ul className="mt-1 divide-y divide-line-soft">
                  {LOW_STOCK.map((x) => (
                    <li key={x.item} className="grid grid-cols-[1fr_auto] gap-x-3 py-3">
                      <span className="text-[14px] font-medium">{t(x.item)}</span>
                      <span className="text-right text-[14px] font-semibold tabular-nums">{t("landing.dash.order", { n: t("landing.packs", { n: x.packs }) })}</span>
                      <span className="text-[12px] text-muted">{t("landing.left", { n: x.onHand })}</span>
                      <span className={`text-right text-[12px] tabular-nums ${x.daysLeft < x.leadDays ? "font-medium text-primary-deep" : "text-muted"}`}>{t("landing.runsOut", { days: days(x.daysLeft) })}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-auto flex items-center justify-between gap-3 rounded-xl bg-blush max-md:hidden px-4 py-3 text-[12px] text-muted">
                  <span>
                    {t("landing.dash.suggested")}
                    <span className="block text-[14px] font-semibold text-ink">{ORDER.code}</span>
                  </span>
                  <span className="text-[20px] font-bold tracking-[-0.02em] whitespace-nowrap text-primary-deep tabular-nums">{f.money(SUPPLIER_A.total)}</span>
                </p>
              </Card>

              <Card className="col-span-full max-md:hidden">
                <h3 className="sr-only">{t("landing.dash.orders")}</h3>
                <ul className="grid gap-x-8 gap-y-3 lg:grid-cols-3">
                  {ORDERS.map((o) => (
                    <li key={o.code} className="flex items-center justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block text-[14px] font-medium">{o.code}</span>
                        <span className="block text-[12px] text-muted">{t(o.item)}</span>
                      </span>
                      <span className={`rounded-md px-2 py-1 text-[12px] font-medium whitespace-nowrap ${TONE[o.status]}`}>{status[o.status]}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        </div>
      </TiltOnScroll>
    </section>
  );
}

const Card = ({ className = "", children }: { className?: string; children: ReactNode }) => <div className={`tile ${className}`}>{children}</div>;

function Kpi({ icon, label, value, note, className = "" }: { icon: ReactNode; label: string; value: string; note?: string; className?: string }) {
  return (
    <Card className={`lg:col-span-2 ${className}`}>
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blush text-primary-deep max-md:hidden" aria-hidden>
        {icon}
      </span>
      <p className="text-[12px] text-muted md:mt-3">{label}</p>
      <p className="mt-0.5 text-[18px] font-semibold sm:text-[20px] tracking-[-0.02em] whitespace-nowrap tabular-nums">{value}</p>
      {note && <p className="mt-1 text-[12px] leading-tight text-muted">{note}</p>}
    </Card>
  );
}

function Donut({ centre }: { centre: string }) {
  const r = 58;
  const round = 2 * Math.PI * r;
  return (
    <div className="relative mx-auto mt-4 h-[180px] w-[180px]" aria-hidden>
      <svg viewBox="0 0 150 150" className="h-full w-full -rotate-90">
        {CATEGORIES.map((c, i) => {
          const before = CATEGORIES.slice(0, i).reduce((sum, x) => sum + x.share, 0);
          return <circle key={c.name} cx="75" cy="75" r={r} fill="none" stroke={SHADES[i]} strokeWidth="18" strokeDasharray={`${(c.share / 100) * round - 3} ${round}`} strokeDashoffset={-(before / 100) * round} />;
        })}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[16px] font-bold tracking-[-0.02em]">{centre}</span>
    </div>
  );
}

function SalesChart({ label, today }: { label: string; today: string }) {
  const [W, H, top] = [360, 150, 16];
  const all = [...SOLD, ...FORECAST.map((d) => d.units)];
  const x = (i: number) => 24 + (i * (W - 30)) / (all.length - 1);
  const y = (v: number) => 8 + (1 - v / top) * (H - 32);
  const line = (from: number, to: number) => all.slice(from, to).map((v, i) => `${i ? "L" : "M"}${x(from + i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const now = SOLD.length - 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="my-2 h-auto w-full" role="img" aria-label={label}>
      <defs>
        <linearGradient id="sold-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#f4512c" stopOpacity="0.22" />
          <stop offset="1" stopColor="#f4512c" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 8, 16].map((v) => (
        <g key={v}>
          <line x1="24" x2={W - 6} y1={y(v)} y2={y(v)} stroke="#eef0f3" />
          <text x="16" y={y(v) + 4} textAnchor="end" fontSize="12" fill="#667085">
            {v}
          </text>
        </g>
      ))}
      <path d={`${line(0, now + 1)} L${x(now)} ${y(0)} L${x(0)} ${y(0)} Z`} fill="url(#sold-area)" />
      <path d={line(0, now + 1)} fill="none" stroke="#f4512c" strokeWidth="2" strokeLinejoin="round" />
      <path d={line(now, all.length)} fill="none" stroke="#c23a19" strokeWidth="2" strokeDasharray="4 4" strokeLinejoin="round" />
      <line x1={x(now)} x2={x(now)} y1="8" y2={y(0)} stroke="#667085" strokeDasharray="2 3" />
      <circle cx={x(now)} cy={y(all[now]!)} r="4" fill="#fff" stroke="#f4512c" strokeWidth="2" />
      <text x={x(now)} y={H - 6} textAnchor="middle" fontSize="12" fill="#667085">
        {today}
      </text>
    </svg>
  );
}
