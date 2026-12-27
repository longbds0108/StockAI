/** What the companion feels, as a small state machine. No browser and no React here, so it can be tested on its own. */
export type Mood = "idle" | "greeting" | "thinking" | "speaking" | "success" | "error" | "sleeping";

export type CompanionEvent =
  | { type: "greet" }
  | { type: "ask" }
  | { type: "answer"; /** characters */ length: number }
  | { type: "fail" }
  /** the question was left behind: nobody will see the answer */
  | { type: "drop" }
  | { type: "wake" }
  /** the time of the present mood is over */
  | { type: "rest" };

/** `ms`: how long the mood lasts before "rest"; null: until something happens */
export type MoodState = { mood: Mood; ms: number | null; speakMs: number };

const IDLE_MS = 45_000;
export const AWAKE: MoodState = { mood: "idle", ms: IDLE_MS, speakMs: 0 };

export function nextMood(state: MoodState, event: CompanionEvent): MoodState {
  switch (event.type) {
    case "greet":
      return state.mood === "thinking" ? state : { ...AWAKE, mood: "greeting", ms: 2600 };
    case "ask":
      return { ...AWAKE, mood: "thinking", ms: null };
    case "answer":
      return { mood: "success", ms: 1100, speakMs: Math.min(4000, 1200 + event.length * 8) };
    case "fail":
      return { ...AWAKE, mood: "error", ms: 5000 };
    case "drop":
      return state.mood === "thinking" ? AWAKE : state;
    case "wake":
      return state.mood === "sleeping" || state.mood === "idle" ? { ...AWAKE } : state;
    case "rest":
      if (state.mood === "success") return { ...AWAKE, mood: "speaking", ms: state.speakMs };
      if (state.mood === "idle") return { ...AWAKE, mood: "sleeping", ms: null };
      return state.ms === null ? state : AWAKE;
  }
}
