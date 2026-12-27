"use client";

import { useSyncExternalStore } from "react";

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};
/** The token after "#" of a link: browsers never send that part. Null while the server-rendered shell is shown. */
export const useHashToken = () => useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => null);
