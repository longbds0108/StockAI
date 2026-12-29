import { BoxGeometry, BufferAttribute, type BufferGeometry, Color, CylinderGeometry, Euler, Matrix4, Object3D, Quaternion, Vector3 } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { V3 } from "./layout";
import { C } from "./palette";

export type Part = { shape: BufferGeometry; color: string; at?: V3; turn?: V3; scale?: V3 };

/** Joins parts into one geometry that is drawn in a single call. The colour of each part goes into its corners. */
export function join(parts: Part[]): BufferGeometry {
  const matrix = new Matrix4();
  const list = parts.map(({ shape, color, at = [0, 0, 0], turn = [0, 0, 0], scale = [1, 1, 1] }) => {
    const g = shape.index ? shape.toNonIndexed() : shape.clone();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    g.applyMatrix4(matrix.compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...turn)), new Vector3(...scale)));
    const c = new Color(color);
    const count = g.attributes.position!.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new BufferAttribute(colors, 3));
    return g;
  });
  const merged = mergeGeometries(list);
  for (const g of list) g.dispose();
  return merged;
}

export const round = (w: number, h: number, d: number, r = 0.06, segments = 2) => new RoundedBoxGeometry(w, h, d, segments, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
export const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
export const tube = (r: number, h: number, sides = 24, top = r) => new CylinderGeometry(top, r, h, sides);

/** A closed carton one unit wide, its bottom at y = 0: rounded edges, the fold in the lid, and tape over the top and down two sides. */
export const carton = join([
  { shape: round(1, 1, 1, 0.035), color: C.kraft, at: [0, 0.5, 0] },
  { shape: box(0.985, 0.012, 0.012), color: C.kraftDark, at: [0, 0.999, 0.09] },
  { shape: box(0.985, 0.012, 0.012), color: C.kraftDark, at: [0, 0.999, -0.09] },
  { shape: box(1.012, 0.012, 0.17), color: C.tape, at: [0, 1.002, 0] },
  { shape: box(0.012, 0.3, 0.17), color: C.tape, at: [0.502, 0.857, 0] },
  { shape: box(0.012, 0.3, 0.17), color: C.tape, at: [-0.502, 0.857, 0] },
  // a printed label on the side that faces the viewer
  { shape: box(0.26, 0.17, 0.01), color: "#f7ede0", at: [0.24, 0.3, 0.502] },
  { shape: box(0.17, 0.03, 0.012), color: C.kraftDark, at: [0.22, 0.33, 0.503] },
  { shape: box(0.12, 0.03, 0.012), color: C.kraftDark, at: [0.195, 0.27, 0.503] },
]);

/** always the same "random" number for the same n, 0 to 1 */
export const vary = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

const helper = new Object3D();
export function pose(x: number, y: number, z: number, turnY = 0, sx = 1, sy = sx, sz = sx): Matrix4 {
  helper.position.set(x, y, z);
  helper.rotation.set(0, turnY, 0);
  helper.scale.set(sx, sy, sz);
  helper.updateMatrix();
  return helper.matrix;
}
export const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/** 0 to 1 with a soft start and a soft end */
export const ramp3 = (k: number) => {
  const c = Math.min(1, Math.max(0, k));
  return c * c * (3 - 2 * c);
};
