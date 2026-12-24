/** Default dates for procurement forms, computed on the server (YYYY-MM-DD, store-independent calendar day in UTC+7). */
export function ymdFromNow(daysAhead: number): string {
  const VN_OFFSET_MS = 7 * 3_600_000;
  return new Date(Date.now() + VN_OFFSET_MS + daysAhead * 86_400_000).toISOString().slice(0, 10);
}
