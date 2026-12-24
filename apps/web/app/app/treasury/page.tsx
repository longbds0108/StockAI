import { Suspense } from "react";
import { ExternalLink, Lock, Unplug, Wallet } from "lucide-react";
import { ModuleUnavailable } from "@/components/app/ModuleUnavailable";
import { CreateOwnerWallet, WalletAddress } from "@/components/app/OwnerWallet";
import { getAppContext } from "@/lib/server/active-store";
import { circleWalletsConfigured, getEnv } from "@/lib/server/env";
import { hasPermission, requireStoreAccess } from "@/lib/server/permissions/access";
import { getOwnerWallet, getOwnerWalletUsdc, type OwnerWalletDto } from "@/lib/server/services/owner-wallet";

export const metadata = { title: "Ngân sách · StockAI" };

const FAUCET = "https://faucet.circle.com/";

export default async function TreasuryPage() {
  const { actor, store } = await getAppContext();
  const arc = store.mode === "ARC_TESTNET";
  const read = await requireStoreAccess(actor, store.id, "store.read");
  const isOwner = hasPermission(read, "treasury.manage");
  const access = arc && isOwner ? await requireStoreAccess(actor, store.id, "treasury.manage") : null;
  const wallet = access ? await getOwnerWallet(access) : null;

  return (
    <ModuleUnavailable
      info={{
        title: "Ngân sách",
        icon: Wallet,
        summary: arc ? "Ví chủ cửa hàng, két tiền thử nghiệm trên Arc Testnet và hạn mức chi của trợ lý AI." : "Hạn mức chi tiêu cho việc nhập hàng.",
        milestone: arc ? "Két và thanh toán: giai đoạn M4–M5" : "Giai đoạn M3",
        capabilities: arc
          ? [
              "Thông tin két (vault) gắn với ví chủ cửa hàng",
              "Số dư khả dụng và số tiền đang khóa cho đơn",
              "Hạn mức của trợ lý AI và chính sách chi tiêu",
              "Đóng băng khẩn cấp",
              "Nạp và rút USDC thử nghiệm, có hộp xác nhận rõ số tiền, người nhận, mạng",
              "Link explorer cho từng giao dịch",
            ]
          : ["Chi tiêu theo ngày và theo kỳ", "Hạn mức chi tiêu", "Quyền của trợ lý AI"],
        principles: [
          "VND và USDC thử nghiệm luôn tách riêng, không bao giờ cộng gộp.",
          "USDC trên Arc Testnet là tiền thử nghiệm, không phải tiền thật.",
          "Mọi thao tác tiền đều cần hộp xác nhận ghi rõ số tiền, người nhận và mạng.",
        ],
        lead: arc ? (
          !isOwner ? (
            <WalletCard icon={<Lock size={17} />} title="Ví do chủ cửa hàng quản lý" sub="Arc Testnet · chain 5042002">
              <p className="text-[13px] leading-relaxed text-muted">Chỉ chủ cửa hàng mới tạo và xem được ví của cửa hàng.</p>
            </WalletCard>
          ) : wallet ? (
            <OwnerWalletView wallet={wallet} />
          ) : !circleWalletsConfigured() ? (
            <WalletCard icon={<Unplug size={17} />} title="Chưa cấu hình ví Circle" sub="Arc Testnet · chain 5042002">
              <p className="text-[13px] leading-relaxed text-muted">
                Máy chủ chưa có Client Key của Circle Modular Wallets nên chưa tạo được ví. Người quản trị cần điền{" "}
                <code className="font-mono text-[12px]">CIRCLE_CLIENT_KEY</code> trong tệp <code className="font-mono text-[12px]">.env</code> của máy chủ.
              </p>
            </WalletCard>
          ) : (
            <WalletCard icon={<Wallet size={17} />} title="Tạo ví chủ cửa hàng" sub="Circle Modular Wallet · passkey · Arc Testnet">
              <CreateOwnerWallet storeId={store.id} clientKey={getEnv().CIRCLE_CLIENT_KEY} clientUrl={getEnv().CIRCLE_CLIENT_URL} usernameBase={`stockai-${store.id.slice(0, 8)}`} />
            </WalletCard>
          )
        ) : undefined,
      }}
    />
  );
}

function WalletCard({ icon, title, sub, badge, children }: { icon: React.ReactNode; title: string; sub: string; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="app-card p-5" aria-label={title}>
      <div className="flex items-center gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-light text-primary ring-1 ring-line-soft">{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="card-title">{title}</h3>
          <p className="text-[12.5px] text-muted">{sub}</p>
        </div>
        {badge}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function OwnerWalletView({ wallet }: { wallet: OwnerWalletDto }) {
  const explorer = getEnv().NEXT_PUBLIC_ARC_EXPLORER.replace(/\/$/, "");
  return (
    <WalletCard
      icon={<Wallet size={17} />}
      title="Ví chủ cửa hàng"
      sub={`Circle Modular Wallet · passkey · Arc Testnet (chain ${wallet.chainId})`}
      badge={<span className="badge badge-success badge-dot shrink-0">Đã tạo</span>}
    >
      <p className="label">Địa chỉ ví</p>
      <WalletAddress address={wallet.address} explorer={explorer} />
      <div className="mt-5">
        <p className="label">Số dư (thử nghiệm)</p>
        <Suspense fallback={<div className="skeleton h-10 w-full max-w-sm" />}>
          <Balance wallet={wallet} />
        </Suspense>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line-soft pt-4 text-[12.5px] text-muted">
        <span>Tạo lúc {new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(wallet.linkedAt))}</span>
        <a className="inline-flex items-center gap-1 font-[560] text-primary hover:text-primary-hover" href={FAUCET} target="_blank" rel="noopener noreferrer">
          Nhận USDC thử nghiệm (faucet Circle) <ExternalLink size={13} />
        </a>
      </div>
      <p className="hint mt-3">Két (vault) và thanh toán nhà cung cấp có từ giai đoạn M4–M5. Hiện StockAI chưa gửi giao dịch nào từ ví này.</p>
    </WalletCard>
  );
}

async function Balance({ wallet }: { wallet: OwnerWalletDto }) {
  let usdc: string;
  try {
    usdc = await getOwnerWalletUsdc(wallet);
  } catch {
    return <p className="alert-error">Không đọc được số dư từ Arc Testnet lúc này. Tải lại trang để thử lại.</p>;
  }
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 ring-1 ring-line-soft">
      <span className="min-w-0 text-[13px] text-ink">
        USDC <span className="ml-2 text-[12px] text-subtle">ERC-20 · 6 chữ số thập phân</span>
      </span>
      <span className="num shrink-0 text-[14px] font-[560] text-ink">
        {usdc} <span className="badge badge-warning ml-1">TESTNET</span>
      </span>
    </div>
  );
}
