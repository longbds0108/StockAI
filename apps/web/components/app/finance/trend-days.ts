/** Every day of the period. A day without an amount stays null: it is not known, which is not the same as zero. */
export function trendDays(trend: { date: string; currency: string; revenueMinor: string }[], period: { from: string; to: string }, currency: string): { date: string; revenueMinor: string | null }[] {
  const by = new Map(trend.filter((d) => d.currency === currency).map((d) => [d.date, d.revenueMinor]));
  const out: { date: string; revenueMinor: string | null }[] = [];
  for (let ms = Date.parse(`${period.from}T00:00:00Z`); ms <= Date.parse(`${period.to}T00:00:00Z`); ms += 86_400_000) {
    const date = new Date(ms).toISOString().slice(0, 10);
    out.push({ date, revenueMinor: by.get(date) ?? null });
  }
  return out;
}
