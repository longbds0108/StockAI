import { type CurrencyCode, CURRENCIES, CURRENCY_CODES, rateToScaled } from "@stockai/shared";

/**
 * Sources of reference exchange rates (ADR-005). A provider returns units of each currency per 1 USD, with the time
 * the source says the rate is for. Only currency codes leave the server: no store, user or amount is ever sent.
 */
export const RATE_BASE: CurrencyCode = "USD";
/** fiat currencies we ask for; stablecoins follow their peg (see engine.ts) */
export const RATE_QUOTES: CurrencyCode[] = CURRENCY_CODES.filter((c) => c !== RATE_BASE && CURRENCIES[c].kind === "FIAT");

export type ProviderRate = { quote: CurrencyCode; rate: string; asOf: Date };
export interface ExchangeRateProvider {
  readonly id: string;
  /** true for invented numbers: they are labelled in the database and on screen */
  readonly synthetic: boolean;
  latest(quotes: readonly CurrencyCode[]): Promise<ProviderRate[]>;
}

/** Name and link shown next to converted amounts (ExchangeRate-API's open endpoint requires the link). */
export const PROVIDER_CREDIT: Record<string, { label: string; url: string | null }> = {
  frankfurter: { label: "Frankfurter", url: "https://frankfurter.dev" },
  "exchangerate-api": { label: "Rates By Exchange Rate API", url: "https://www.exchangerate-api.com" },
  mock: { label: "DEMO", url: null },
};

const TIMEOUT_MS = 5000;
async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" }, cache: "no-store", redirect: "error" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The numbers are external input: keep only well-formed positive rates for currencies we asked for. */
function clean(quotes: readonly CurrencyCode[], rows: { quote: unknown; rate: unknown; asOf: Date }[]): ProviderRate[] {
  const out: ProviderRate[] = [];
  for (const r of rows) {
    const quote = quotes.find((q) => q === r.quote);
    if (!quote || typeof r.rate !== "number" || Number.isNaN(r.asOf.getTime()) || r.asOf.getTime() > Date.now() + 86_400_000) continue;
    try {
      const rate = String(r.rate);
      rateToScaled(rate);
      out.push({ quote, rate, asOf: r.asOf });
    } catch {
      // malformed rate: skipped, the pair then has no new rate
    }
  }
  return out;
}

/** Central-bank reference rates, no key (https://frankfurter.dev). */
export const frankfurter: ExchangeRateProvider = {
  id: "frankfurter",
  synthetic: false,
  async latest(quotes) {
    const body = await getJson(`https://api.frankfurter.dev/v2/rates?base=${RATE_BASE}&quotes=${quotes.join(",")}`);
    if (!Array.isArray(body)) throw new Error("unexpected response");
    return clean(quotes, body.filter((r) => r?.base === RATE_BASE).map((r) => ({ quote: r.quote, rate: r.rate, asOf: new Date(`${r.date}T00:00:00Z`) })));
  },
};

/** Second source, no key, updated once a day (https://www.exchangerate-api.com/docs/free). */
export const exchangeRateApi: ExchangeRateProvider = {
  id: "exchangerate-api",
  synthetic: false,
  async latest(quotes) {
    const body = (await getJson(`https://open.er-api.com/v6/latest/${RATE_BASE}`)) as { result?: string; base_code?: string; time_last_update_unix?: number; rates?: Record<string, number> };
    if (body.result !== "success" || body.base_code !== RATE_BASE || !body.rates) throw new Error("unexpected response");
    const asOf = new Date((body.time_last_update_unix ?? Number.NaN) * 1000);
    return clean(quotes, quotes.map((q) => ({ quote: q, rate: body.rates![q], asOf })));
  },
};

/** Invented round numbers for tests and offline development. */
const MOCK_RATES: Partial<Record<CurrencyCode, string>> = { VND: "25000", EUR: "0.9", SGD: "1.3", THB: "34", JPY: "160" };
export const mockProvider: ExchangeRateProvider = {
  id: "mock",
  synthetic: true,
  async latest(quotes) {
    const asOf = new Date(new Date().toISOString().slice(0, 10));
    return quotes.flatMap((quote) => (MOCK_RATES[quote] ? [{ quote, rate: MOCK_RATES[quote], asOf }] : []));
  },
};
