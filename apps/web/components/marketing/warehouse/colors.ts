/** The colours of the page itself, read from its CSS variables (app/globals.css), so that the model follows the design. */
const NAMES = ["--color-primary", "--color-primary-deep", "--color-primary-soft", "--color-glow", "--color-blush", "--color-ink", "--color-body", "--color-line", "--color-success"];

/** The worker has no page to read from: it gets these colours as its name, which it knows before any other message. */
export function pageColors(): Record<string, string> {
  if (typeof document === "undefined") return JSON.parse(self.name || "{}");
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(NAMES.map((name) => [name, style.getPropertyValue(name).trim()]));
}
const page = pageColors();
const css = (name: string, otherwise: string) => page[name] || otherwise;

export const C = {
  primary: css("--color-primary", "#f4512c"),
  deep: css("--color-primary-deep", "#c23a19"),
  soft: css("--color-primary-soft", "#ff9c83"),
  glow: css("--color-glow", "#ffc4b5"),
  blush: css("--color-blush", "#fff1ec"),
  ink: css("--color-ink", "#101828"),
  body: css("--color-body", "#475467"),
  line: css("--color-line", "#e5e7eb"),
  success: css("--color-success", "#16a34a"),
  white: "#ffffff",
  // materials of the warehouse
  slate: "#2b3548",
  steel: "#98a2b3",
  floor: "#aab1be",
  // the edge of the base: light, so that the model does not weigh on the white page
  rim: "#f1f3f8",
  kerb: "#f4f6fa",
  kraft: "#fabd78",
  kraftDark: "#cf8f4f",
  tape: "#ffe9c9",
  wood: "#efcc9c",
  woodDark: "#d3a873",
};
