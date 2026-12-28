"use client";

import { useState } from "react";
import { ExternalLink, QrCode } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { useI18n } from "@/lib/i18n/client";
import { FAUCET } from "@/lib/links";
import { addressQr } from "@/lib/qr";
import { ChainRef } from "./Address";

type Props = { address: string; explorerUrl: string | null; /** a chain on this computer has no faucet */ faucet: boolean };

/** The owner's wallet to receive USDC: a code to scan, the address in full, and what must not be sent there. */
export function WalletAddress({ address, explorerUrl, faucet }: Props) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:gap-5">
      <AddressQr address={address} />
      <div className="w-full min-w-0 space-y-3">
        <div><p className="label">{t("treasury.walletAddress")}</p><ChainRef value={address} explorerUrl={explorerUrl} /></div>
        <ul className="list-disc space-y-1 pl-4 text-[12.5px] leading-relaxed text-muted">
          <li>{t("receive.onlyArc")}</li>
          <li>{t("receive.notVault")}</li>
        </ul>
        {faucet && <a className="inline-flex items-center gap-1 text-[12.5px] font-[560] text-primary hover:text-primary-hover" href={FAUCET} target="_blank" rel="noopener noreferrer">{t("treasury.getTestUsdcCircleFaucet")}{" "}<ExternalLink size={13} /></a>}
      </div>
    </div>
  );
}

function AddressQr({ address }: { address: string }) {
  const { t } = useI18n();
  const rows = addressQr(address);
  const d = rows.flatMap((row, r) => row.map((dark, c) => (dark ? `M${c + 4} ${r + 4}h1v1h-1z` : ""))).join("");
  // four light modules around the code belong to it: without them a camera may not find it
  return (
    <svg role="img" aria-label={t("receive.qr")} viewBox={`0 0 ${rows.length + 8} ${rows.length + 8}`} shapeRendering="crispEdges" className="h-auto w-[184px] shrink-0 rounded-xl bg-white ring-1 ring-line-soft">
      <path d={d} fill="#000" />
    </svg>
  );
}

export function ReceiveUsdc(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(true)}><QrCode size={15} />{t("receive.button")}</button>
      <Drawer open={open} onClose={() => setOpen(false)} title={t("receive.button")} description={t("receive.scan")}>
        <div className="pb-6"><WalletAddress {...props} /></div>
      </Drawer>
    </>
  );
}
