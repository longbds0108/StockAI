"use client";

import { createContext, useContext } from "react";

/** The one time of the scene. It stands still while the scene is off screen, so nothing jumps when it comes back. */
export class SceneClock {
  time = 3.2;
  advance(seconds: number) {
    this.time += Math.min(seconds, 0.05);
  }
}
const Clock = createContext<SceneClock | null>(null);
export const ClockProvider = Clock.Provider;
export function useSceneClock() {
  const clock = useContext(Clock);
  if (!clock) throw new Error("no scene clock");
  return clock;
}
