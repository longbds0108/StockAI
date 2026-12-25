import { formatMoney } from "@stockai/shared";
import { getI18n } from "@/lib/i18n/server";
import { loadRates } from "@/lib/server/fx/engine";
import { PROVIDER_CREDIT } from "@/lib/server/fx/providers";

/**
 * "≈" line under an original amount: what it is worth in other currencies, for information. The original stays above
 * it. Nothing is shown when no usable rate is stored.
 */
export async function Converted({ minor, currency, to }: { minor: string; currency: string; to: string[] }) {
  const { t, fmt, locale } = await getI18n();
  const targets = [...new Set(to)].filter((c) => c !== currency);
  if (!targets.length) return null;
  const rates = await loadRates();
  const got = targets.flatMap((c) => {
    const r = rates.convert(BigInt(minor), currency, c);
    return r ? [{ c, r }] : [];
  });
  if (!got.length) return null;
  const first = got[0]!.r;
  const credits = [...new Set(got.flatMap((x) => x.r.provider.split("+")))].flatMap((p) => (PROVIDER_CREDIT[p]?.url ? [{ label: PROVIDER_CREDIT[p]!.label, url: PROVIDER_CREDIT[p]!.url! }] : []));
  return (
    <p className="mt-1 text-[12px] text-subtle">
      ≈ {got.map(({ c, r }) => formatMoney(r.toMinor, c, locale, { maxDigits: 2 })).join(" · ")}{" "}
      {t(first.stale ? "fx.oldRate" : "fx.rateOf", { date: fmt.day(first.asOf) })}
      {got.some((x) => x.r.assumesPeg) ? ` ${t("fx.pegNote")}` : ""}
      {got.some((x) => x.r.synthetic) ? " DEMO." : ""}{" "}
      {credits.map((x) => (
        <a key={x.url} href={x.url} target="_blank" rel="noopener noreferrer" className="underline">
          {x.label}
        </a>
      ))}
    </p>
  );
}
