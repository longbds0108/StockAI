import { ExternalLink } from "lucide-react";
import { CreateOwnerWallet } from "@/components/app/OwnerWallet";
import { RefreshButton } from "@/components/ui/RefreshButton";
import type { OwnerSigner } from "@/lib/client/owner-wallet";
import { getI18n } from "@/lib/i18n/server";
import { FAUCET } from "@/lib/links";
import type { TreasuryDto } from "@/lib/server/services/treasury";
import { ChainRef } from "./Address";
import { ChangeLimits, CreateVault, Deposit } from "./VaultActions";

export const VAULT_STEPS = ["WALLET", "USDC", "CREATE", "DEPOSIT", "LIMITS"] as const;
export type VaultStep = (typeof VAULT_STEPS)[number];

/** Which part of the vault is missing, from what the server read on the chain. Null: everything is there. */
export function vaultStep(d: TreasuryDto, balance: string | null): VaultStep | null {
  const s = d.vault?.state ?? null;
  if (!d.wallet) return "WALLET";
  const funded = s !== null && (s.freeMinor !== "0" || s.lockedMinor !== "0");
  // the network fee is paid in USDC too, so an empty wallet can do nothing yet
  if (!funded && balance === "0") return "USDC";
  if (!d.vault) return "CREATE";
  if (!funded) return "DEPOSIT";
  return s!.maxOrderMinor === "0" ? "LIMITS" : null;
}

/** Wallet, test USDC, vault, deposit, limits: one step open at a time, each with its own button. */
export async function VaultSetup({ d, signer, balance, access, email }: { d: TreasuryDto; signer: OwnerSigner | null; balance: string | null; access: { storeId: string; userId: string; appId: string } | null; email: string }) {
  const { t, fmt } = await getI18n();
  const now = vaultStep(d, balance);
  if (now === null) return null;
  const at = VAULT_STEPS.indexOf(now);
  const action = () => {
    if (now === "WALLET") return access ? <CreateOwnerWallet access={access} email={email} /> : <p className="alert-info">{t("treasury.circleWalletsAreNotConfigured")}</p>;
    if (now === "USDC")
      return (
        <div className="space-y-3">
          <div className="rounded-lg bg-canvas px-4 py-3"><ChainRef value={d.wallet!.address} explorerUrl={null} /></div>
          <div className="flex flex-wrap items-center gap-2">
            <a className="btn btn-primary" href={FAUCET} target="_blank" rel="noopener noreferrer">{t("vaultSetup.faucet")}<ExternalLink size={15} /></a>
            <RefreshButton label={t("vaultSetup.received")} />
          </div>
        </div>
      );
    if (!d.configured) return <p className="alert-info">{t("treasury.notConfiguredBody")}</p>;
    if (!signer) return <p className="alert-info">{t("treasury.noSignerHere")}</p>;
    if (now === "CREATE") return <CreateVault signer={signer} />;
    if (now === "DEPOSIT") return <Deposit signer={signer} availableMinor={balance} />;
    return <ChangeLimits signer={signer} now={d.vault!.state!} ceilings={d.ceilings} />;
  };
  return (
    <ol className="space-y-1" aria-label={t("vaultSetup.title")}>
      {VAULT_STEPS.map((x, i) => (
        <li key={x} aria-current={i === at ? "step" : undefined} className={`flex gap-3 rounded-xl p-3 sm:p-4 ${i === at ? "bg-white ring-1 ring-primary-soft/50" : ""}`}>
          <span className={`mt-px inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-[640] ${i < at ? "bg-success text-white" : i === at ? "bg-primary-deep text-white" : "bg-canvas text-subtle ring-1 ring-line"}`}>{i < at ? "✓" : i + 1}</span>
          <div className="min-w-0 flex-1">
            <p className={`text-[14px] font-[600] ${i > at ? "text-subtle" : ""}`}>{t(`vaultSetup.${x}`)}{i < at && <span className="sr-only"> · {t("common.done")}</span>}{x === "USDC" && i < at && balance !== null && <span className="ml-2 text-[12.5px] font-[480] text-muted">{t("vaultSetup.inWallet", { amount: fmt.money(balance, "USDC") })}</span>}</p>
            {i === at && (
              <div className="mt-1 space-y-4">
                <p className="text-[13px] leading-relaxed text-muted">{t(`vaultSetup.${x}.why`)}</p>
                {action()}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
