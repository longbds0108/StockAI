"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { apiWrite, useIdempotencyKey, type ApiError } from "@/lib/client/api";
import { useI18n } from "@/lib/i18n/client";
import { useDeviceTimeZone } from "../RegionFields";

/** Opens the person's own sample store; the first time it is made (synthetic data only, no transaction). */
export function OpenDemo() {
  const { t, fmt, language } = useI18n();
  const timezone = useDeviceTimeZone();
  const router = useRouter();
  const idem = useIdempotencyKey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  async function open() {
    setPending(true);
    setError(null);
    const body = { language, timezone };
    const res = await apiWrite<{ storeId: string }>("POST", "/api/v1/stores/demo", body, { key: idem.keyFor(JSON.stringify(body)) });
    if (!res.ok) {
      idem.reset();
      setError(res.error);
      return setPending(false);
    }
    const sw = new FormData();
    sw.set("storeId", res.data.storeId);
    await fetch("/app/switch", { method: "POST", body: sw, credentials: "same-origin" });
    router.replace("/app/dashboard");
    router.refresh();
  }
  return (
    <div className="shrink-0">
      <button type="button" className="btn btn-ghost" onClick={open} disabled={pending} aria-busy={pending}><FlaskConical size={16} />{t(pending ? "demo.opening" : "demo.open")}</button>
      {error && <p role="alert" className="field-error mt-2">{fmt.error(error.code)}</p>}
    </div>
  );
}
