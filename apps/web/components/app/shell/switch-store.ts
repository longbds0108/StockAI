"use client";

import { useRouter } from "next/navigation";

/** Opens another of the person's stores. The server checks the membership again. */
export function useSwitchStore(current: string) {
  const router = useRouter();
  return async (id: string) => {
    if (id === current) return;
    const f = new FormData();
    f.set("storeId", id);
    await fetch("/app/switch", { method: "POST", body: f, credentials: "same-origin" });
    router.push("/app/dashboard");
    router.refresh();
  };
}
