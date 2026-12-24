import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ReceiptForm } from "@/components/app/procurement/ReceiptForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { getAppContext } from "@/lib/server/active-store";
import { orNotFound } from "@/lib/server/procurement/not-found";
import { requireStoreAccess } from "@/lib/server/permissions/access";
import { getOrder } from "@/lib/server/services/orders";

export const metadata = { title: "Ghi nhận hàng nhập · StockAI" };

export default async function ReceivePage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const { actor, store } = await getAppContext();
  const access = await requireStoreAccess(actor, store.id, "order.read");
  const o = await orNotFound(getOrder(access, orderId));
  const open = o.lines.filter((l) => l.qtyOpen > 0);
  const can = o.actions.receive && open.length > 0;

  return (
    <>
      <Link href={`/app/orders/${o.id}`} className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={15} aria-hidden /> Đơn {o.number}
      </Link>
      <PageHeader
        title="Ghi nhận hàng nhập"
        subtitle="Chỉ số lượng nhận tốt mới được nhập kho. Hàng hỏng hoặc sai hàng được ghi lại nhưng không tính vào tồn."
      />
      <section className="app-card p-5">
        {can ? (
          <ReceiptForm
            storeId={store.id}
            orderId={o.id}
            lines={open.map((l) => ({ id: l.id, productName: l.productName, baseUnit: l.baseUnit, qtyOrdered: l.qtyOrdered, qtyOpen: l.qtyOpen }))}
          />
        ) : (
          <p className="text-[14px] text-muted">Đơn này không còn hàng chờ nhận, hoặc trạng thái hiện tại không cho phép ghi nhận hàng.</p>
        )}
      </section>
    </>
  );
}
