"use client";

import { useMemo } from "react";
import { Boxes } from "./Boxes";
import { join, type Part, round, vary } from "./geometry";
import type { Stack } from "./layout";
import { C } from "./colors";
import { matte } from "./palette";

const X = -7.05;
const DEPTH = 1.2;
const BAY = 2.95;
const LEVELS = 5;
const STEP = 1.06;
const FIRST = 0.22;
const BAYS = [-5.1, -1.95, 1.2];

function racks() {
  const parts: Part[] = [];
  const height = FIRST + LEVELS * STEP - 0.25;
  for (const z of BAYS) {
    for (const dz of [-1, 1])
      for (const dx of [-1, 1]) parts.push({ shape: round(0.1, height, 0.1, 0.025), color: C.slate, at: [X + (dx * DEPTH) / 2, height / 2, z + (dz * BAY) / 2] });
    for (let l = 0; l < LEVELS; l++) {
      const y = FIRST + l * STEP;
      parts.push({ shape: round(DEPTH + 0.02, 0.05, BAY, 0.02), color: C.steel, at: [X, y - 0.03, z] });
      // the beams in front and at the open end carry the colour of the brand
      parts.push({ shape: round(0.07, 0.15, BAY, 0.025), color: C.primary, at: [X + DEPTH / 2 + 0.03, y - 0.06, z] });
      parts.push({ shape: round(DEPTH, 0.09, 0.06, 0.02), color: C.slate, at: [X, y - 0.06, z + BAY / 2] });
    }
  }
  return parts;
}

function stock(lite: boolean): Stack[] {
  const list: Stack[] = [];
  const across = lite ? 3 : 4;
  BAYS.forEach((z, b) => {
    for (let l = 0; l < LEVELS; l++) {
      const wide = (BAY - 0.3) / across;
      for (let i = 0; i < across; i++) {
        const n = b * 100 + l * 10 + i;
        // a few gaps: shelves that never run out would tell nothing
        if (vary(n) > 0.9 && l > 0) continue;
        const h = 0.62 + 0.22 * vary(n + 3);
        list.push({ at: [X + 0.02 + 0.06 * vary(n + 5), FIRST + l * STEP, z - (BAY - 0.3) / 2 + wide * (i + 0.5)], size: [DEPTH - 0.12, h, wide - 0.05 - 0.06 * vary(n + 8)] });
      }
    }
  });
  return list;
}

/** Three tall racks in a row, five levels each. */
export function StorageShelves({ lite }: { lite: boolean }) {
  const frame = useMemo(() => join(racks()), []);
  const items = useMemo(() => stock(lite), [lite]);
  return (
    <group>
      <mesh geometry={frame} material={matte} castShadow receiveShadow />
      <Boxes items={items} />
    </group>
  );
}
