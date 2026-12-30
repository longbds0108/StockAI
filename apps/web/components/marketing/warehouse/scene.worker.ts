import { buildScene, type Scene, type SceneOptions, type SceneSize } from "./scene";

export type ToWorker = { start: SceneOptions & { canvas: OffscreenCanvas } } | { size: SceneSize } | { running: boolean } | { look: [number, number] };
export type FromWorker = "ready" | "lost";

const say = (word: FromWorker) => self.postMessage(word);
let scene: Promise<Scene> | null = null;

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if ("start" in data) {
    const { canvas, ...options } = data.start;
    scene = buildScene(canvas, options, () => say("ready"), () => say("lost"));
    scene.catch(() => say("lost"));
  } else {
    void scene?.then((s) => ("size" in data ? s.resize(data.size) : "running" in data ? s.run(data.running) : s.look(...data.look)), () => {});
  }
};
