import { pageColors } from "./colors";
import type { FromWorker, ToWorker } from "./scene.worker";
import type { Scene, SceneSize } from "./scene";
import { type DashboardText, paintScreen } from "./screen";

type Options = { text: DashboardText; lite: boolean; running: boolean; onReady: () => void; onLost: () => void };

/**
 * Starts the moving warehouse in `box`. Building it takes most of a second of work, so it is built and drawn in a worker:
 * the page keeps scrolling and answering. A browser that cannot draw from a worker keeps the still picture.
 */
export async function startWarehouse(box: HTMLElement, { text, lite, running, onReady, onLost }: Options): Promise<Pick<Scene, "run" | "stop"> | null> {
  const canvas = document.createElement("canvas");
  if (!("transferControlToOffscreen" in canvas)) return null;
  const screen = await paintScreen(text);
  if (!box.isConnected) return null;
  canvas.style.cssText = "display:block;width:100%;height:100%";
  box.append(canvas);
  const size = (): SceneSize => ({ width: box.clientWidth, height: box.clientHeight, ratio: window.devicePixelRatio });
  const worker = new Worker(new URL("./scene.worker.ts", import.meta.url), { type: "module", name: JSON.stringify(pageColors()) });
  const send = (message: ToWorker, give: Transferable[] = []) => worker.postMessage(message, give);
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => (data === "ready" ? onReady() : onLost());
  worker.onerror = onLost;
  const surface = canvas.transferControlToOffscreen();
  send({ start: { canvas: surface, screen, size: size(), running, lite } }, [surface, screen]);

  const observer = new ResizeObserver(() => send({ size: size() }));
  observer.observe(box);
  const look = (e: PointerEvent) => send({ look: [(e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1] });
  const mouse = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (mouse) window.addEventListener("pointermove", look, { passive: true });
  return {
    run: (on) => send({ running: on }),
    stop() {
      observer.disconnect();
      window.removeEventListener("pointermove", look);
      worker.terminate();
      canvas.remove();
    },
  };
}
