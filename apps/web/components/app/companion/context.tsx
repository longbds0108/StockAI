"use client";

import { createContext, useContext } from "react";
import type { CompanionEvent } from "./moods";

/** How the chat tells the companion what is going on. Without a companion on the page it does nothing. */
export const CompanionContext = createContext<(event: CompanionEvent) => void>(() => {});
export const useTellCompanion = () => useContext(CompanionContext);
