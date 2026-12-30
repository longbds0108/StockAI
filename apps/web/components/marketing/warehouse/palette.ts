import { CanvasTexture, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace } from "three";
import { C } from "./colors";

/** one shared set of materials; the colour of each part is in its geometry */
export const matte = new MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.02 });
export const paper = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, emissive: C.kraft, emissiveIntensity: 0.1 });
export const metal = new MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.55 });

/** a canvas to paint a texture on, in the page or in the worker */
const makeCanvas = (size: number) => (typeof document === "undefined" ? new OffscreenCanvas(size, size) : Object.assign(document.createElement("canvas"), { width: size, height: size }));

/** fine grain for the floor */
function grain() {
  const size = 256;
  const canvas = makeCanvas(size);
  const g = canvas.getContext("2d") as CanvasRenderingContext2D;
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
  const canvas = makeCanvas(256);
  const g = canvas.getContext("2d") as CanvasRenderingContext2D;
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
