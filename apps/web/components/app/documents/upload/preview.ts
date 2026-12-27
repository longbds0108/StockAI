/** Pictures of a chosen file, made in the browser: the first one is the thumbnail, all of them fill the progress bar. */
export type Preview = { frames: HTMLCanvasElement[] };

const SIDE = 480;
const VIDEO_FRAMES = 8;

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

function shrink(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, SIDE / Math.max(width, height));
  const c = canvas(width * scale, height * scale);
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

async function imageFrames(file: File) {
  const bitmap = await createImageBitmap(file);
  const frame = shrink(bitmap, bitmap.width, bitmap.height);
  bitmap.close();
  return [frame];
}

const event = (el: HTMLMediaElement, name: string) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("video timeout")), 4000);
    el.addEventListener(name, () => (clearTimeout(timer), resolve()), { once: true });
    el.addEventListener("error", () => (clearTimeout(timer), reject(new Error("video error"))), { once: true });
  });

async function videoFrames(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = video.playsInline = true;
    video.preload = "auto";
    video.src = url;
    await event(video, "loadeddata");
    const length = Number.isFinite(video.duration) ? video.duration : 0;
    const frames: HTMLCanvasElement[] = [];
    for (let i = 0; i < (length ? VIDEO_FRAMES : 1); i++) {
      const at = (length * (i + 0.5)) / VIDEO_FRAMES;
      if (length) {
        const seeked = event(video, "seeked");
        video.currentTime = at;
        await seeked;
      }
      frames.push(shrink(video, video.videoWidth, video.videoHeight));
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A sheet of paper with a folded corner and the kind of file on it, in the colours of the app. */
function documentFrame(file: File) {
  const [w, h, fold] = [340, 440, 76];
  const css = getComputedStyle(document.body);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const c = canvas(w, h);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(w - fold, 0);
  g.lineTo(w, fold);
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.fill();
  g.fillStyle = token("--color-glow");
  g.beginPath();
  g.moveTo(w - fold, 0);
  g.lineTo(w, fold);
  g.lineTo(w - fold, fold);
  g.fill();
  g.fillStyle = token("--color-line");
  for (const [y, width] of [[116, 150], [148, 210], [212, 260], [244, 230], [276, 260]] as const) g.fillRect(40, y, width, 12);
  g.fillStyle = token("--color-primary");
  g.beginPath();
  g.roundRect(40, 330, 128, 64, 14);
  g.fill();
  g.fillStyle = "#fff";
  g.font = `700 34px ${css.fontFamily}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const kind = file.name.includes(".") ? file.name.split(".").pop()!.slice(0, 4).toUpperCase() : "FILE";
  g.fillText(kind, 104, 364);
  return c;
}

export async function previewOf(file: File): Promise<Preview> {
  try {
    if (file.type.startsWith("image/")) return { frames: await imageFrames(file) };
    if (file.type.startsWith("video/")) return { frames: await videoFrames(file) };
  } catch {
    // not readable as a picture here: the server decides what the file is, the screen shows a plain document
  }
  return { frames: [documentFrame(file)] };
}
