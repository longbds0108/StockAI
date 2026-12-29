import { CanvasTexture, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from "three";

/** The colours of the page itself, read from its CSS variables (app/globals.css), so that the model follows the design. */
const style = getComputedStyle(document.documentElement);
const css = (name: string, otherwise: string) => style.getPropertyValue(name).trim() || otherwise;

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

/** one shared set of materials; the colour of each part is in its geometry */
export const matte = new MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.02 });
export const paper = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, emissive: C.kraft, emissiveIntensity: 0.1 });
export const metal = new MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.55 });

/** fine grain for the floor */
function grain() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const image = g.createImageData(size, size);
  let seed = 7;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = 214 + (seed % 41);
    image.data.set([v, v, v, 255], i);
  }
  g.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(0.35, 0.35);
  return texture;
}
const floorGrain = grain();
export const floorMaterial = new MeshStandardMaterial({ color: C.floor, roughness: 0.92, roughnessMap: floorGrain, bumpMap: floorGrain, bumpScale: 0.6 });
export const rimMaterial = new MeshStandardMaterial({ color: C.rim, roughness: 0.6, emissive: C.rim, emissiveIntensity: 0.22 });

/** a soft round shadow for the ground under the model */
export function softShadow() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const g = canvas.getContext("2d")!;
  const fade = g.createRadialGradient(128, 128, 30, 128, 128, 128);
  fade.addColorStop(0, "rgba(16,24,40,0.5)");
  fade.addColorStop(0.55, "rgba(16,24,40,0.24)");
  fade.addColorStop(1, "rgba(16,24,40,0)");
  g.fillStyle = fade;
  g.fillRect(0, 0, 256, 256);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
