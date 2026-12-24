"use client";

import { useState, useSyncExternalStore } from "react";
import { KeyRound } from "lucide-react";
import { signIn } from "next-auth/webauthn";

const noop = () => () => {};
const hasWebAuthn = () => typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";

export function PasskeySignInButton() {
  const supported = useSyncExternalStore(noop, hasWebAuthn, () => true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setPending(true);
    setError(null);
    try {
      const res = await signIn("passkey", { action: "authenticate", redirectTo: "/app", redirect: false });
      if (res?.ok && !res.error) {
        window.location.href = res.url ?? "/app";
        return;
      }
      setError("Không đăng nhập được bằng passkey. Hãy thử lại hoặc dùng email.");
    } catch (e) {
      const name = (e as { name?: string })?.name;
      setError(
        name === "NotAllowedError" || name === "AbortError"
          ? "Đã hủy, hoặc thiết bị này chưa có passkey cho StockAI."
          : "Không đăng nhập được bằng passkey. Hãy thử lại hoặc dùng email.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <button type="button" onClick={go} disabled={!supported || pending} className="btn btn-ghost w-full">
        <KeyRound size={17} /> {pending ? "Đang chờ passkey…" : "Đăng nhập bằng passkey"}
      </button>
      {!supported && <p className="hint text-center">Trình duyệt này không hỗ trợ passkey.</p>}
      {error && (
        <p role="alert" className="field-error text-center">
          {error}
        </p>
      )}
    </div>
  );
}
