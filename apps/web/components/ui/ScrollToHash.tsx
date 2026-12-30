"use client";

import { useEffect } from "react";

/** For parts that arrive after the page: a link to #id was followed before the id was there. */
export function ScrollToHash() {
  useEffect(() => {
    if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return null;
}
