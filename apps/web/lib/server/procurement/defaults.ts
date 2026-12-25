/** Default dates for procurement forms, computed on the server: a calendar day (YYYY-MM-DD) in the store's time zone. */
export function ymdFromNow(daysAhead: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + daysAhead * 86_400_000));
}
