import sharp from "sharp";

/**
 * Erases table borders before OCR. Tesseract reads a page as one block of text, and the lines of a bordered table
 * make it lose the rows inside (docs/evidence/M3.1.md, section 5).
 *
 * A border is a connected group of dark pixels far wider or taller than a letter, and mostly empty inside. Only its
 * long straight runs are painted white, so a letter that touches a line keeps its other strokes. The runs may be
 * short: a photo tilted by two or three degrees turns each line into small steps. A page without borders is returned
 * unchanged.
 */
export async function eraseRuling(gray: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(gray).grayscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  // compared with the paper around it, not with a fixed value: phone photos have shadows
  const paper = await sharp(data, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(4, w / 120)).grayscale().raw().toBuffer();
  const n = w * h;
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) dark[i] = data[i]! < paper[i]! * 0.85 ? 1 : 0;

  const minWidth = w * 0.12;
  const minHeight = w * 0.06;
  const minRun = Math.max(12, Math.round(w * 0.015));
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const members: number[] = [];
  let erased = 0;
  for (let start = 0; start < n; start++) {
    if (!dark[start] || seen[start]) continue;
    let top = 0;
    let [x0, x1, y0, y1] = [w, 0, h, 0];
    members.length = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const i = stack[--top]!;
      members.push(i);
      const x = i % w;
      const y = (i - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (dark[j] && !seen[j]) {
            seen[j] = 1;
            stack[top++] = j;
          }
        }
      }
    }
    const [cw, ch] = [x1 - x0 + 1, y1 - y0 + 1];
    if (cw < minWidth && ch < minHeight) continue;
    // a logo, a photo or a dark header band is filled; a border is not, unless it is one thin line
    const thin = Math.min(cw, ch) <= Math.max(8, w * 0.01);
    if (!thin && members.length > cw * ch * 0.35) continue;
    for (const i of members) {
      const x = i % w;
      let [a, b] = [x, x];
      const row = i - x;
      while (a > 0 && dark[row + a - 1] && b - a < minRun) a--;
      while (b < w - 1 && dark[row + b + 1] && b - a < minRun) b++;
      let long = b - a >= minRun;
      if (!long) {
        let [c, d] = [i, i];
        while (c >= w && dark[c - w] && d - c < minRun * w) c -= w;
        while (d < n - w && dark[d + w] && d - c < minRun * w) d += w;
        long = d - c >= minRun * w;
      }
      if (!long) continue;
      erased++;
      // the soft edge of the line goes with it
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy * w + dx;
          if (j >= 0 && j < n && (!dark[j] || (dx === 0 && dy === 0))) data[j] = Math.max(data[j]!, paper[j]!);
        }
      }
    }
  }
  if (erased === 0) return gray;
  return sharp(data, { raw: { width: w, height: h, channels: 1 } }).withMetadata({ density: 72 }).png().toBuffer();
}
