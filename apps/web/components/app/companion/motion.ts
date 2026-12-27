/** Where the companion is: the middle of the ball in the window, and its size. */
export type Place = { x: number; y: number; scale: number };
/** the ball is drawn at this size and only ever scaled down, so it stays sharp */
export const BALL = 80;

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const bezier = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};
/** a spring let go at 0 and pulled to 1; `damping` below 1 overshoots a little */
export const spring = (seconds: number, frequency = 11, damping = 0.62) => {
  const w = frequency * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-damping * frequency * seconds) * (Math.cos(w * seconds) + ((damping * frequency) / w) * Math.sin(w * seconds));
};

/** The points between two places: on a spring, or along a Bézier curve that first lifts off and then falls into place. */
export function path(from: Place, to: Place, kind: "spring" | "curve", ms: number): Place[] {
  const steps = Math.max(2, Math.round(ms / 20));
  const lift = Math.min(120, Math.hypot(to.x - from.x, to.y - from.y) * 0.22);
  return Array.from({ length: steps + 1 }, (_, i) => {
    if (i === steps) return to;
    const t = i / steps;
    if (kind === "spring") {
      const k = spring((t * ms) / 1000);
      return { x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k), scale: Math.max(0, lerp(from.scale, to.scale, k)) };
    }
    const k = smooth(t);
    return {
      x: bezier(from.x, lerp(from.x, to.x, 0.25), to.x, to.x, k),
      y: bezier(from.y, from.y - lift, lerp(from.y, to.y, 0.35) - lift / 2, to.y, k),
      scale: lerp(from.scale, to.scale, k),
    };
  });
}
