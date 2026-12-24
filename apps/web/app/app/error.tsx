"use client";

import Link from "next/link";
import { RotateCw, WifiOff } from "lucide-react";

/** Error recovery for workspace pages: say what happened, offer retry, never a blank screen. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div className="app-card mx-auto mt-6 max-w-lg">
      <div className="flex flex-col items-center px-6 py-12 text-center">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-danger-bg text-danger">
          <WifiOff size={20} />
        </span>
        <h1 className="mt-4 text-[17px] font-[640]">{offline ? "Mất kết nối mạng" : "Không tải được trang này"}</h1>
        <p className="mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-muted">
          {offline ? "Kiểm tra Wi-Fi hoặc dữ liệu di động rồi thử lại." : "Đã có lỗi khi lấy dữ liệu. Dữ liệu của bạn không bị thay đổi."}
        </p>
        {error.digest && <p className="mt-2 font-mono text-[11px] text-subtle">Mã lỗi: {error.digest}</p>}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <button onClick={reset} className="btn btn-primary">
            <RotateCw size={16} /> Thử lại
          </button>
          <Link href="/app/dashboard" className="btn btn-ghost">
            Về tổng quan
          </Link>
        </div>
      </div>
    </div>
  );
}
