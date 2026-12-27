import { describe, expect, it } from "vitest";
import { AWAKE, nextMood, type CompanionEvent, type MoodState } from "@/components/app/companion/moods";
import { path, spring } from "@/components/app/companion/motion";
import { DEFAULT_QUESTIONS, questionsFor } from "@/components/app/companion/suggestions";

const run = (...events: CompanionEvent[]) => events.reduce<MoodState>(nextMood, AWAKE);

describe("companion moods", () => {
  it("thinks until the answer is there, is glad, speaks, and rests", () => {
    const thinking = run({ type: "ask" });
    expect(thinking).toMatchObject({ mood: "thinking", ms: null });
    // neither time nor a pointer nearby ends it
    expect(nextMood(nextMood(thinking, { type: "rest" }), { type: "wake" }).mood).toBe("thinking");
    expect(nextMood(thinking, { type: "greet" }).mood).toBe("thinking");
    const glad = nextMood(thinking, { type: "answer", length: 100 });
    expect(glad.mood).toBe("success");
    const speaking = nextMood(glad, { type: "rest" });
    expect(speaking).toMatchObject({ mood: "speaking", ms: 2000 });
    expect(nextMood(speaking, { type: "rest" })).toEqual(AWAKE);
  });
  it("falls asleep when nothing happens and wakes up", () => {
    const asleep = run({ type: "rest" });
    expect(asleep).toMatchObject({ mood: "sleeping", ms: null });
    expect(nextMood(asleep, { type: "rest" }).mood).toBe("sleeping");
    expect(nextMood(asleep, { type: "wake" })).toEqual(AWAKE);
  });
  it("a failed or abandoned question does not leave it thinking", () => {
    expect(run({ type: "ask" }, { type: "fail" }).mood).toBe("error");
    expect(run({ type: "ask" }, { type: "fail" }, { type: "rest" }).mood).toBe("idle");
    expect(run({ type: "ask" }, { type: "drop" }).mood).toBe("idle");
  });
});

describe("companion movement", () => {
  const from = { x: 700, y: 450, scale: 1 };
  const to = { x: 1400, y: 860, scale: 0.6 };
  it("starts where it is and ends exactly at the target, without a jump", () => {
    for (const kind of ["spring", "curve"] as const) {
      const p = path(from, to, kind, 900);
      expect(p[0]!.x).toBeCloseTo(from.x);
      expect(p[0]!.scale).toBeCloseTo(from.scale);
      expect(p.at(-1)).toEqual(to);
      const steps = p.slice(1).map((q, i) => Math.hypot(q.x - p[i]!.x, q.y - p[i]!.y));
      expect(Math.max(...steps)).toBeLessThan(Math.hypot(to.x - from.x, to.y - from.y) * 0.15);
      expect(steps.at(-1)).toBeLessThan(6);
    }
  });
  it("the curve gets smaller all the way; the spring overshoots only a little", () => {
    const sizes = path(from, to, "curve", 900).map((q) => q.scale);
    expect(sizes.every((s, i) => i === 0 || s <= sizes[i - 1]!)).toBe(true);
    const peak = Math.max(...Array.from({ length: 200 }, (_, i) => spring(i / 100)));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThan(1.12);
  });
});

it("suggested questions belong to the page", () => {
  expect(questionsFor("/app/orders/123")[0]).toBe("assistant.areAnyPurchaseOrdersWaiting");
  expect(questionsFor("/app/forecast/risk")).not.toEqual(questionsFor("/app/forecast"));
  expect(questionsFor("/app/dashboard")).toBe(DEFAULT_QUESTIONS);
});
