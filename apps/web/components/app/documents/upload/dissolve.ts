import type { Preview } from "./preview";

/**
 * The thumbnail falls apart into its own pixels, and the pixels build the progress bar. Canvas 2D, no library.
 * The picture follows the upload: `sent()` is the part that has really left the browser, and what is drawn may
 * lag behind it on a fast connection but never runs ahead of it. The end is drawn only after `confirm()`.
 */

/** px; the check mark in the dialog is placed on the same centre */
export const STAGE = { height: 284, thumb: 164, centre: 108, bar: 44, barTop: 216, side: 24 };

/** the whole picture takes at least this long, however fast the file went */
const SHORTEST = 1.2;
const INTRO = 0.45;

type Cell = { x: number; y: number; at: number; colour: string };
type Dot = { x: number; y: number; bend: number; drop: number; row: number; size: number; alpha: number; age: number; life: number; colour: string };
type Spark = { x: number; y: number; vx: number; vy: number; age: number; size: number; colour: string };

export type Dissolve = { confirm(): void; fail(): void; destroy(): void };

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
/** the same "random" number for the same place, so that the edge of the bar does not flicker */
const noise = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};
const bezier = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

export function startDissolve(
  canvas: HTMLCanvasElement,
  preview: Preview,
  opts: { reduced: boolean; colours: string[]; /** the part really sent, 0 to 1 */ sent: () => number; /** what is on the screen now, 0 to 1 */ onShown: (part: number) => void; /** the bar is full, the server has confirmed, and the last pixel has landed */ onSettled: () => void },
): Dissolve {
  const g = canvas.getContext("2d")!;
  const phone = matchMedia("(pointer: coarse)").matches || (navigator.hardwareConcurrency ?? 8) <= 4;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cell = phone ? 4 : 3;
  let limit = phone ? 700 : 1600;

  // ---------- the thumbnail, and the order in which its cells leave: from the bottom up, with a ragged edge ----------
  const first = preview.frames[0]!;
  const fit = Math.min(STAGE.thumb / first.width, STAGE.thumb / first.height);
  const tw = Math.max(cell * 4, Math.round(first.width * fit));
  const th = Math.max(cell * 4, Math.round(first.height * fit));
  const whole = layer(tw, th, (c) => {
    c.beginPath();
    c.roundRect(0, 0, tw, th, 8);
    c.clip();
    c.drawImage(first, 0, 0, tw, th);
  });
  const thumb = layer(tw, th, (c) => c.drawImage(whole, 0, 0, tw, th));
  const thumbG = thumb.getContext("2d")!;
  const pixels = whole.getContext("2d")!.getImageData(0, 0, whole.width, whole.height);
  const cells: Cell[] = [];
  for (let y = 0; y < th; y += cell) {
    for (let x = 0; x < tw; x += cell) {
      const i = (Math.min(whole.height - 1, Math.floor((y + cell / 2) * dpr)) * whole.width + Math.min(whole.width - 1, Math.floor((x + cell / 2) * dpr))) * 4;
      const [r, gr, b, a] = pixels.data.subarray(i, i + 4);
      cells.push({ x, y, at: (1 - (y + cell) / th) * 0.84 + noise(x, y) * 0.16, colour: a! > 40 ? `rgb(${r} ${gr} ${b})` : "" });
    }
  }
  cells.sort((a, b) => a.at - b.at);
  let gone = 0;

  // ---------- the bar: the frames side by side, in the shape of a pill ----------
  let width = 0;
  let barWidth = 0;
  let strip = whole;
  let stripPixels: ImageData | null = null;
  function layout() {
    width = canvas.clientWidth;
    barWidth = width - STAGE.side * 2;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(STAGE.height * dpr);
    strip = layer(barWidth, STAGE.bar, (c) => {
      c.beginPath();
      c.roundRect(0, 0, barWidth, STAGE.bar, STAGE.bar / 2);
      c.clip();
      const video = preview.frames.length > 1;
      const count = video ? preview.frames.length : Math.max(1, Math.round(barWidth / clamp((STAGE.bar * first.width) / first.height, 44, 120)));
      const tile = barWidth / count;
      for (let i = 0; i < count; i++) {
        const f = preview.frames[i % preview.frames.length]!;
        const scale = Math.max(tile / f.width, STAGE.bar / f.height);
        const [sw, sh] = [tile / scale, STAGE.bar / scale];
        c.drawImage(f, (f.width - sw) / 2, (f.height - sh) / 2, sw, sh, i * tile, 0, tile - 1.5, STAGE.bar);
      }
    });
    stripPixels = strip.getContext("2d")!.getImageData(0, 0, strip.width, strip.height);
  }
  function stripColour(x: number, y: number) {
    const p = stripPixels!;
    const i = (clamp(Math.floor(y * dpr), 0, p.height - 1) * p.width + clamp(Math.floor(x * dpr), 0, p.width - 1)) * 4;
    return p.data[i + 3]! > 40 ? `rgb(${p.data[i]} ${p.data[i + 1]} ${p.data[i + 2]})` : "";
  }
  layout();
  const observer = new ResizeObserver(() => canvas.clientWidth && canvas.clientWidth !== width && layout());
  observer.observe(canvas);

  // ---------- state ----------
  const dots: Dot[] = [];
  const sparks: Spark[] = [];
  let sent = 0;
  let shown = 0;
  let movedAt = 0;
  let confirmed = false;
  let failed = false;
  let settled = false;
  let calm = 0; // 1: no loose pixels at the head of the bar
  let faded = 0; // after a failure: 1 when the thumbnail is whole again
  let clock = 0;
  let last = 0;
  let slow = 0;
  let owed = 0;
  let frame = 0;
  const spring = { value: opts.reduced ? 1 : 0.55, speed: 0 };

  function emit(c: Cell) {
    if (!c.colour || dots.length >= limit) return;
    dots.push({
      x: (width - tw) / 2 + c.x,
      y: STAGE.centre - th / 2 + c.y,
      bend: (Math.random() - 0.5) * 90,
      drop: 30 + Math.random() * 60,
      row: 5 + Math.random() * (STAGE.bar - 10),
      size: 1 + Math.random() * (cell - 0.5),
      alpha: 0.55 + Math.random() * 0.45,
      age: 0,
      life: 0.6 + Math.random() * 0.65,
      colour: c.colour,
    });
  }

  function settle() {
    if (settled) return;
    settled = true;
    if (!opts.reduced) {
      for (let i = 0; i < 26; i++) {
        const angle = (i / 26) * Math.PI * 2 + Math.random() * 0.3;
        const speed = 90 + Math.random() * 90;
        sparks.push({ x: width / 2, y: STAGE.centre, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, size: 1.5 + Math.random() * 2, colour: opts.colours[i % opts.colours.length]! });
      }
    }
    opts.onSettled();
  }

  function step(dt: number) {
    clock += dt;
    const now = confirmed ? 1 : clamp(opts.sent());
    if (now > sent) movedAt = clock;
    sent = Math.max(sent, now);
    // stiffness 170, damping 15: one small overshoot
    spring.speed += (170 * (1 - spring.value) - 15 * spring.speed) * dt;
    spring.value += spring.speed * dt;

    if (failed) {
      faded = Math.min(1, faded + dt * 2.5);
      return;
    }
    if (opts.reduced) shown = sent;
    else if (clock > INTRO) shown = Math.min(sent, shown + dt / SHORTEST);

    if (!opts.reduced) {
      while (gone < cells.length && (shown >= 1 || cells[gone]!.at < shown)) {
        const c = cells[gone++]!;
        thumbG.clearRect(c.x - 0.2, c.y - 0.2, cell + 0.4, cell + 0.4);
        emit(c);
      }
      // a slow upload frees few cells a second: loose pixels from the edge keep the stream alive while data really moves
      if (shown > 0 && shown < 1 && clock - movedAt < 1.5) {
        owed += dt * (phone ? 70 : 140);
        for (; owed >= 1; owed--) emit(cells[Math.min(cells.length - 1, gone + Math.floor(Math.random() * 260))]!);
      }
      for (let i = dots.length - 1; i >= 0; i--) {
        const d = dots[i]!;
        d.age += dt;
        if (d.age >= d.life) {
          dots[i] = dots[dots.length - 1]!;
          dots.pop();
        }
      }
      if (shown >= 1 && confirmed && !dots.length) calm = Math.min(1, calm + dt * 3);
      for (const s of sparks) {
        s.age += dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= 1 - 2.6 * dt;
        s.vy *= 1 - 2.6 * dt;
      }
    } else if (confirmed) calm = 1;
    if (shown >= 1 && confirmed && calm >= 1) settle();
  }

  function draw() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, STAGE.height);
    const left = STAGE.side;
    g.fillStyle = "rgb(255 255 255 / 0.1)";
    g.beginPath();
    g.roundRect(left, STAGE.barTop, barWidth, STAGE.bar, STAGE.bar / 2);
    g.fill();

    const loose = opts.reduced ? 0 : 26 * (1 - calm); // px at the head of the bar that are still falling into place
    const head = shown * barWidth;
    const solid = clamp(head - loose, 0, barWidth);
    const visible = failed ? 1 - faded : 1;
    if (head > 0 && visible > 0) {
      g.globalAlpha = visible;
      if (solid >= 1) g.drawImage(strip, 0, 0, solid * dpr, strip.height, left, STAGE.barTop, solid, STAGE.bar);
      for (let x = Math.floor(solid / 3) * 3; x < head; x += 3) {
        const chance = (head - x) / (loose || 1);
        for (let y = 0; y < STAGE.bar; y += 3) {
          if (x < solid || noise(x, y) > chance) continue;
          const colour = stripColour(x, y);
          if (!colour) continue;
          g.fillStyle = colour;
          g.fillRect(left + x, STAGE.barTop + y, 2.5, 2.5);
        }
      }
    }

    // the cloud around the head of the bar: always there while the file is on its way
    if (!opts.reduced && !failed && shown > 0 && calm < 1) {
      const count = Math.round((phone ? 26 : 46) * (1 - calm));
      for (let i = 0; i < count; i++) {
        const turn = clock * (1.2 + noise(i, 1) * 2) + i;
        const reach = 6 + noise(i, 2) * 20;
        const x = clamp(head - 6 + Math.cos(turn) * reach, 2, barWidth - 2);
        const y = STAGE.bar / 2 + Math.sin(turn * 1.3) * (STAGE.bar / 2 + 4) * noise(i, 3);
        const colour = stripColour(clamp(x, 0, barWidth - 1), clamp(y, 6, STAGE.bar - 6));
        if (!colour) continue;
        const size = 1 + noise(i, 4) * 2.5;
        g.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(turn * 1.7));
        g.fillStyle = colour;
        g.fillRect(left + x, STAGE.barTop + y, size, size);
      }
    }

    const cx = width / 2;
    if (opts.reduced ? !settled : shown < 1 || failed) {
      const s = spring.value;
      const y = STAGE.centre + (1 - s) * 40;
      const box = [cx - (tw / 2) * s, y - (th / 2) * s, tw * s, th * s] as const;
      g.globalAlpha = clamp(clock / 0.2);
      g.drawImage(opts.reduced ? whole : thumb, ...box);
      if (failed && faded > 0) {
        g.globalAlpha = faded;
        g.drawImage(whole, ...box);
      }
    }

    if (!failed) {
      for (const d of dots) {
        const t = d.age / d.life;
        const k = t * t * (2.2 - 1.2 * t); // leaves slowly, arrives fast
        const tx = left + clamp(head - 8, 2, barWidth - 4);
        const ty = STAGE.barTop + d.row;
        const size = d.size * (1 - 0.25 * k);
        g.globalAlpha = d.alpha * Math.min(1, t * 12 + 0.4);
        g.fillStyle = d.colour;
        g.fillRect(bezier(d.x, d.x + d.bend * 0.5, tx + d.bend, tx, k), bezier(d.y, d.y + d.drop, ty - 46, ty, k), size, size);
      }
    }
    for (const s of sparks) {
      const a = 1 - s.age / 0.9;
      if (a <= 0) continue;
      g.globalAlpha = a;
      g.fillStyle = s.colour;
      g.fillRect(s.x, s.y, s.size, s.size);
    }
    g.globalAlpha = 1;
  }

  function tick(now: number) {
    const ms = last ? now - last : 16;
    last = now;
    // fewer pixels on a device that cannot keep up
    slow = ms > 24 ? slow + 1 : Math.max(0, slow - 0.25);
    if (slow > 12) {
      limit = Math.max(200, Math.round(limit * 0.6));
      slow = 0;
    }
    step(Math.min(ms, 50) / 1000);
    draw();
    opts.onShown(shown);
    const still = failed ? faded >= 1 : settled && sparks.every((s) => s.age > 0.9);
    frame = still ? 0 : requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);

  // a hidden tab gets no animation frames: the result must not wait for them
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    confirm() {
      confirmed = true;
      timer = setTimeout(() => {
        shown = calm = 1;
        dots.length = 0;
        opts.onShown(1);
        settle();
        draw();
      }, 5000);
    },
    fail() {
      failed = true;
      if (!frame) frame = requestAnimationFrame(tick);
    },
    destroy() {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      observer.disconnect();
    },
  };

  function layer(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
    const c = document.createElement("canvas");
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    paint(ctx);
    return c;
  }
}
