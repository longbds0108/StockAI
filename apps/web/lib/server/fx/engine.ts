import { randomUUID } from "node:crypto";
import { type CurrencyCode, convertMinor, crossRate, CURRENCIES, isCurrencyCode, logEvent, rateToScaled, safeErrorMessage, SETTLEMENT_CURRENCY } from "@stockai/shared";
import { getDb } from "../db";
import { getEnv } from "../env";
import { hitRateLimit } from "../rate-limit";
import type { Tx } from "../services/procurement-common";
import { exchangeRateApi, type ExchangeRateProvider, frankfurter, mockProvider, RATE_BASE, RATE_QUOTES } from "./providers";

/**
 * Exchange Rate Engine (ADR-005): reads providers, keeps the history, converts for display, takes snapshots.
 * A converted amount is information. It never replaces an original amount and never decides what is paid.
 *
 * Stablecoins have no market rate here: 1 USDC is taken as 1 USD, and every result that relies on that says so
 * (`assumesPeg`).
 */

/** Older than this, a rate is shown as out of date. Four days covers a weekend plus a holiday. */
export const STALE_AFTER_MS = 4 * 86_400_000;
/** Older than this, a rate is not used at all: no estimate is better than a wrong one. */
export const UNUSABLE_AFTER_MS = 14 * 86_400_000;
/** A new rate this far from the last recent one is refused as a likely data error. */
const MAX_JUMP = 0.25;
const REFRESH_EVERY_MS = 60 * 60 * 1000;

let override: ExchangeRateProvider[] | null = null;
export function setProvidersForTests(p: ExchangeRateProvider[] | null) {
  override = p;
}
export function activeProviders(): ExchangeRateProvider[] {
  if (override) return override;
  switch (getEnv().FX_PROVIDER) {
    case "off":
      return [];
    case "mock":
      return [mockProvider];
    case "exchangerate-api":
      return [exchangeRateApi, frankfurter];
    default:
      return [frankfurter, exchangeRateApi];
  }
}

type Leg = { rate: string; asOf: Date; provider: string; synthetic: boolean };
export type Conversion = {
  toMinor: bigint;
  /** units of `to` per one unit of `from` */
  rate: string;
  asOf: Date;
  provider: string;
  stale: boolean;
  assumesPeg: boolean;
  synthetic: boolean;
};

/** Rates as of one moment. All conversions on one screen use the same table. */
export class RateTable {
  constructor(
    private readonly legs: ReadonlyMap<string, Leg>,
    private readonly now: number = Date.now(),
  ) {}

  convert(minor: bigint, from: string, to: string): Conversion | null {
    if (!isCurrencyCode(from) || !isCurrencyCode(to) || from === to) return null;
    const a = this.leg(from);
    const b = this.leg(to);
    if (!a || !b) return null;
    const known = [a, b].filter((l): l is Leg => l !== "BASE");
    const oldest = known.reduce((m, l) => Math.min(m, l.asOf.getTime()), Number.POSITIVE_INFINITY);
    const age = known.length ? this.now - oldest : 0;
    if (age > UNUSABLE_AFTER_MS) return null;
    const rate = crossRate(a === "BASE" ? "1" : a.rate, b === "BASE" ? "1" : b.rate);
    return {
      toMinor: convertMinor(minor, from, to, rate),
      rate,
      asOf: new Date(known.length ? oldest : this.now),
      provider: [...new Set(known.map((l) => l.provider))].join("+") || "peg",
      stale: age > STALE_AFTER_MS,
      assumesPeg: [from, to].some((c) => CURRENCIES[c].kind === "STABLECOIN"),
      synthetic: known.some((l) => l.synthetic),
    };
  }

  private leg(code: CurrencyCode): Leg | "BASE" | null {
    const info = CURRENCIES[code];
    const fiat = info.kind === "STABLECOIN" ? info.peg : code;
    return fiat === RATE_BASE ? "BASE" : (this.legs.get(fiat) ?? null);
  }
}

type Reader = Pick<ReturnType<typeof getDb>, "exchangeRate"> | Tx;

/** The newest stored rate of each currency. Reads the database only; never waits for a provider. */
export async function loadRates(db: Reader = getDb(), now = Date.now()): Promise<RateTable> {
  const providers = activeProviders();
  const legs = new Map<string, Leg>();
  if (providers.length) {
    const rows = await db.exchangeRate.findMany({
      where: { base: RATE_BASE, quote: { in: RATE_QUOTES }, provider: { in: providers.map((p) => p.id) }, asOf: { gte: new Date(now - UNUSABLE_AFTER_MS) } },
      orderBy: [{ asOf: "desc" }, { fetchedAt: "desc" }],
      distinct: ["quote"],
    });
    for (const r of rows) legs.set(r.quote, { rate: r.rate.toFixed(), asOf: r.asOf, provider: r.provider, synthetic: r.isSynthetic });
  }
  return new RateTable(legs, now);
}

/** Asks the providers in order until every currency has a rate; stores what they return. History is append-only. */
export async function fetchAndStoreRates(now = new Date()): Promise<{ stored: number; missing: CurrencyCode[] }> {
  const db = getDb();
  let missing: CurrencyCode[] = [...RATE_QUOTES];
  let stored = 0;
  for (const p of activeProviders()) {
    if (!missing.length) break;
    try {
      const got = await p.latest(missing);
      const accepted: typeof got = [];
      for (const r of got) {
        const last = await db.exchangeRate.findFirst({
          where: { base: RATE_BASE, quote: r.quote, isSynthetic: p.synthetic, asOf: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
          orderBy: [{ asOf: "desc" }, { fetchedAt: "desc" }],
        });
        const ratio = last ? Number(r.rate) / Number(last.rate) : 1;
        if (Math.abs(ratio - 1) > MAX_JUMP) logEvent("warn", "fx.rate_refused", { provider: p.id, quote: r.quote, rate: r.rate, previous: last!.rate.toFixed() });
        else accepted.push(r);
      }
      const res = await db.exchangeRate.createMany({
        data: accepted.map((r) => ({ id: randomUUID(), provider: p.id, base: RATE_BASE, quote: r.quote, rate: r.rate, asOf: r.asOf, fetchedAt: now, isSynthetic: p.synthetic })),
        skipDuplicates: true,
      });
      stored += res.count;
      missing = missing.filter((q) => !accepted.some((r) => r.quote === q));
    } catch (err) {
      logEvent("warn", "fx.provider_failed", { provider: p.id, detail: safeErrorMessage(err) });
    }
  }
  return { stored, missing };
}

/** Called after a page was sent. At most one fetch per hour for all web instances, and none when today's rates are in. */
export async function refreshRatesIfNeeded(): Promise<void> {
  try {
    const providers = activeProviders();
    if (!providers.length) return;
    const today = new Date(new Date().toISOString().slice(0, 10));
    const fresh = await getDb().exchangeRate.findMany({ where: { base: RATE_BASE, provider: { in: providers.map((p) => p.id) }, asOf: { gte: today } }, select: { quote: true }, distinct: ["quote"] });
    if (RATE_QUOTES.every((q) => fresh.some((f) => f.quote === q))) return;
    if (await hitRateLimit(`fx-refresh:${providers[0]!.id}`, 1, REFRESH_EVERY_MS)) return;
    await fetchAndStoreRates();
  } catch (err) {
    logEvent("warn", "fx.refresh_failed", { detail: safeErrorMessage(err) });
  }
}

/* ---------------- snapshots ---------------- */

export type SnapshotSubject =
  | { type: "QUOTE"; id: string; revision: number; event: "CONFIRMED" }
  | { type: "ORDER"; id: string; revision: number; event: "SUBMITTED" | "APPROVED" };

/**
 * Records the rate that applied at a business event, into the store's currency and into USDC, in the caller's
 * transaction. No usable rate means no snapshot; the event itself never waits for or depends on a rate.
 */
export async function snapshotRates(tx: Tx, storeId: string, subject: SnapshotSubject, amount: { minor: bigint; currency: string }): Promise<number> {
  const store = await tx.store.findUniqueOrThrow({ where: { id: storeId }, select: { currency: true } });
  const targets = [...new Set([store.currency, SETTLEMENT_CURRENCY])].filter((c) => c !== amount.currency);
  if (!targets.length) return 0;
  const rates = await loadRates(tx);
  const data = targets.flatMap((to) => {
    const c = rates.convert(amount.minor, amount.currency, to);
    // a rate too small for 18 decimals would be stored as zero
    if (!c || c.stale || rateToScaled(c.rate) <= 0n) return [];
    return [{
      storeId, subjectType: subject.type, subjectId: subject.id, subjectRevision: subject.revision, event: subject.event,
      fromCurrency: amount.currency, toCurrency: to, fromMinor: amount.minor, toMinor: c.toMinor,
      rate: c.rate, provider: c.provider, asOf: c.asOf, assumesPeg: c.assumesPeg, isSynthetic: c.synthetic,
    }];
  });
  if (!data.length) return 0;
  return (await tx.fxSnapshot.createMany({ data, skipDuplicates: true })).count;
}

export async function listSnapshots(db: Reader | Tx, storeId: string, subjectId: string) {
  const rows = await (db as Tx).fxSnapshot.findMany({ where: { storeId, subjectId }, orderBy: [{ createdAt: "asc" }, { toCurrency: "asc" }] });
  return rows.map((r) => ({
    event: r.event, revision: r.subjectRevision, fromCurrency: r.fromCurrency, toCurrency: r.toCurrency,
    fromMinor: r.fromMinor.toString(), toMinor: r.toMinor.toString(), rate: r.rate.toFixed(), provider: r.provider,
    asOf: r.asOf.toISOString(), assumesPeg: r.assumesPeg, synthetic: r.isSynthetic, at: r.createdAt.toISOString(),
  }));
}
export type FxSnapshotDto = Awaited<ReturnType<typeof listSnapshots>>[number];
