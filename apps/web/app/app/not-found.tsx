import Link from "next/link";
import { SearchX } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";

export default function NotFound() {
  return (
    <div className="app-card mx-auto mt-6 max-w-lg">
      <EmptyState icon={SearchX} title="Không tìm thấy" action={<Link href="/app/dashboard" className="btn btn-ghost">Về tổng quan</Link>}>
        Trang hoặc dữ liệu này không tồn tại, hoặc không thuộc cửa hàng bạn đang xem.
      </EmptyState>
    </div>
  );
}
