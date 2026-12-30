"use client";

import { useMemo } from "react";
import { Boxes } from "./Boxes";
import { box, join, type Part, round } from "./geometry";
import { CONTAINERS, LOOSE, PALLETS, type Stack, type V3 } from "./layout";
import { C } from "./colors";
import { matte } from "./palette";

const LIFTED = 0.16;

/** A small shipping container with ribbed walls. `open` is the end without a wall. */
function container({ at, length, depth, height }: { at: [number, number]; length: number; depth: number; height: number }, open: 1 | -1, main: string, edge: string) {
  const parts: Part[] = [];
  const put = (shape: Part["shape"], color: string, x: number, y: number, z: number, turn?: V3) => parts.push({ shape, color, at: [at[0] + x, LIFTED + y, at[1] + z], turn });
  const wall = 0.08;
  // walls, floor and roof
  for (const s of [-1, 1]) put(box(length, height, wall), main, 0, height / 2, s * (depth / 2 - wall / 2));
  put(box(length, wall, depth), main, 0, height - wall / 2, 0);
  put(box(length, wall, depth), C.woodDark, 0, wall / 2, 0);
  put(box(wall, height, depth), main, -open * (length / 2 - wall / 2), height / 2, 0);
  put(box(0.02, height - 0.2, depth - 0.2), C.ink, -open * (length / 2 - wall - 0.02), height / 2, 0);
  // ribs
  const ribs = Math.round(length / 0.27);
  for (let i = 0; i < ribs; i++) {
    const x = -length / 2 + 0.2 + (i * (length - 0.4)) / (ribs - 1);
    put(round(0.12, height - 0.3, 0.07, 0.025), main, x, height / 2, depth / 2 + 0.01);
    put(round(0.12, 0.06, depth - 0.3, 0.025), main, x, height + 0.01, 0);
  }
  const across = Math.round(depth / 0.27);
  if (open === -1) for (let i = 0; i < across; i++) put(round(0.07, height - 0.3, 0.12, 0.025), main, length / 2 + 0.01, height / 2, -depth / 2 + 0.2 + (i * (depth - 0.4)) / (across - 1));
  // the frame
  for (const x of [-1, 1])
    for (const z of [-1, 1]) put(round(0.14, height + 0.06, 0.14, 0.035), edge, (x * (length - 0.06)) / 2, height / 2, (z * (depth - 0.06)) / 2);
  for (const y of [0.04, height])
    for (const s of [-1, 1]) {
      put(round(length + 0.06, 0.13, 0.13, 0.035), edge, 0, y, (s * (depth - 0.04)) / 2);
      put(round(0.13, 0.13, depth + 0.06, 0.035), edge, (s * (length - 0.04)) / 2, y, 0);
    }
  // feet
  for (const x of [-1, 0, 1]) parts.push({ shape: round(0.2, LIFTED, depth - 0.1, 0.03), color: C.woodDark, at: [at[0] + x * (length / 2 - 0.2), LIFTED / 2, at[1]] });
  return parts;
}

/** the doors of the container on the left, both open */
function doors() {
  const { at, length, depth, height } = CONTAINERS.inbound;
  const parts: Part[] = [];
  for (const s of [-1, 1]) {
    const angle = s === 1 ? -1.95 : 1.95;
    const w = depth / 2 - 0.06;
    // hinged at the corner: closed it would lie across the end
    const hinge: [number, number] = [at[0] + length / 2 + 0.04, at[1] + (s * depth) / 2];
    const direction = Math.PI / 2 - (s === 1 ? 0 : Math.PI);
    const turn = direction + angle;
    const x = hinge[0] + (Math.cos(turn) * w) / 2;
    const z = hinge[1] - (Math.sin(turn) * w) / 2;
    parts.push({ shape: round(w, height - 0.16, 0.08, 0.03), color: C.slate, at: [x, LIFTED + height / 2, z], turn: [0, turn, 0] });
    for (const y of [0.35, 0.65]) parts.push({ shape: round(w - 0.16, 0.07, 0.14, 0.02), color: C.body, at: [x, LIFTED + height * y, z], turn: [0, turn, 0] });
  }
  return parts;
}

function goods(lite: boolean): Stack[] {
  const { at, length } = CONTAINERS.inbound;
  const size: V3 = [0.7, 0.56, 0.62];
  const list: Stack[] = [...LOOSE];
  for (const { at: p, boxes } of PALLETS) for (const [x, level, z, turn] of boxes) if (!lite || level < 2) list.push({ at: [p[0] + x, 0.26 + level * size[1], p[1] + z], size, turn });
  for (const [x, y, z] of [[-0.45, 0, -0.5], [-0.45, 0, 0.18], [-0.5, 1, -0.46], [-1.2, 0, -0.45], [-1.2, 0, 0.3]] as const) list.push({ at: [at[0] + length / 2 + x, LIFTED + 0.08 + y * size[1], at[1] + z], size });
  return list;
}

/** Two containers, one where goods arrive and one where they leave, and the cartons around them. */
export function ShippingContainers({ lite }: { lite: boolean }) {
  const shell = useMemo(() => join([...container(CONTAINERS.outbound, -1, C.primary, C.deep), ...container(CONTAINERS.inbound, 1, C.slate, C.ink), ...doors()]), []);
  const items = useMemo(() => goods(lite), [lite]);
  return (
    <group>
      <mesh geometry={shell} material={matte} castShadow receiveShadow />
      <Boxes items={items} seed={200} />
    </group>
  );
}
