import { C } from "./colors";

/** The words on the screen, in the language of the page. */
export type DashboardText = { example: string; inventory: string; forecast: string; revenue: string; reorder: string; categories: string[]; items: { name: string; left: string }[] };

export const W = 11.4;
export const H = 6.5;
const DENSITY = 180;
export const PAD = 0.36;
const LEFT = 4.35;
const RIGHT = W - PAD * 2 - LEFT - 0.3;
const ROW = 2.16;
type Card = { x: number; y: number; w: number; h: number };
/** top left corner of each card, measured from the middle of the screen */
const top = H / 2 - 1.3;
export const CARDS: Record<"inventory" | "forecast" | "revenue" | "reorder", Card> = {
  inventory: { x: -W / 2 + PAD, y: top, w: LEFT, h: ROW },
  forecast: { x: -W / 2 + PAD + LEFT + 0.3, y: top, w: RIGHT, h: ROW },
  revenue: { x: -W / 2 + PAD, y: top - ROW - 0.28, w: LEFT, h: ROW + 0.12 },
  reorder: { x: -W / 2 + PAD + LEFT + 0.3, y: top - ROW - 0.28, w: RIGHT, h: ROW + 0.12 },
};
export const SHARES = [C.primary, C.ink, C.soft, C.steel, C.glow];
function draw(canvas: HTMLCanvasElement, text: DashboardText) {
  canvas.width = W * DENSITY;
  canvas.height = H * DENSITY;
  const g = canvas.getContext("2d")!;
  const family = getComputedStyle(document.body).fontFamily;
  const px = (x: number) => (x + W / 2) * DENSITY;
  const py = (y: number) => (H / 2 - y) * DENSITY;
  const write = (words: string, x: number, y: number, size: number, weight: number, color: string, align: CanvasTextAlign = "left", max?: number) => {
    let s = size;
    g.font = `${weight} ${s * DENSITY}px ${family}`;
    // long words of one language get a little smaller instead of running into the next thing
    while (max && s > size * 0.6 && g.measureText(words).width > max * DENSITY) g.font = `${weight} ${(s -= 0.01) * DENSITY}px ${family}`;
    g.fillStyle = color;
    g.textAlign = align;
    g.textBaseline = "middle";
    g.fillText(words, px(x), py(y));
  };
  const plate = (x: number, y: number, w: number, h: number, r: number, fill: string, line?: string) => {
    g.beginPath();
    g.roundRect(px(x), py(y), w * DENSITY, h * DENSITY, r * DENSITY);
    g.fillStyle = fill;
    g.fill();
    if (line) {
      g.strokeStyle = line;
      g.lineWidth = 3;
      g.stroke();
    }
  };
  g.fillStyle = C.white;
  g.fillRect(0, 0, canvas.width, canvas.height);
  write("StockAI", -W / 2 + 1.3, H / 2 - 0.61, 0.56, 700, C.ink);
  // says on the screen itself that these are no real figures
  g.font = `600 ${0.3 * DENSITY}px ${family}`;
  const wide = g.measureText(text.example).width / DENSITY + 0.5;
  plate(W / 2 - PAD - wide, H / 2 - 0.36, wide, 0.5, 0.25, C.blush);
  write(text.example, W / 2 - PAD - wide / 2, H / 2 - 0.6, 0.3, 600, C.deep, "center");
  for (const [name, c] of Object.entries(CARDS) as [keyof typeof CARDS, Card][]) {
    plate(c.x, c.y, c.w, c.h, 0.2, "#f1f3f6", C.line);
    write(text[name], c.x + 0.24, c.y - 0.36, 0.34, 650, C.ink, "left", c.w - 0.48);
  }
  // guide lines behind the two charts
  for (const c of [CARDS.inventory, CARDS.forecast])
    for (let i = 0; i < 3; i++) {
      g.fillStyle = "#d5dae2";
      g.fillRect(px(c.x + 0.24), py(c.y - 0.85 - i * 0.52), (c.w - 0.48) * DENSITY, 3);
    }
  const r = CARDS.revenue;
  text.categories.forEach((name, i) => {
    const y = r.y - 0.75 - i * 0.34;
    plate(r.x + 2.2, y + 0.09, 0.18, 0.18, 0.05, SHARES[i]!);
    write(name, r.x + 2.5, y, 0.25, 500, C.body, "left", 1.7);
  });
  const o = CARDS.reorder;
  text.items.forEach((item, i) => {
    const y = o.y - 0.88 - i * 0.58;
    write(item.name, o.x + 0.24, y, 0.27, 550, C.ink, "left", 2);
    plate(o.x + 2.42, y + 0.09, 2.2, 0.18, 0.09, "#d5dae2");
    write(item.left, o.x + o.w - 0.24, y, 0.27, 650, i === 0 ? C.deep : C.body, "right", 1.1);
  });
}

/** Painted in the page, because only the page has its font; upside down, as WebGL reads a picture. */
export async function paintScreen(text: DashboardText): Promise<ImageBitmap> {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  draw(canvas, text);
  return createImageBitmap(canvas, { imageOrientation: "flipY" });
}
