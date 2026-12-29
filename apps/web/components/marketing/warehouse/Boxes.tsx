"use client";

import { useLayoutEffect, useRef } from "react";
import { Color, type InstancedMesh } from "three";
import { carton, pose, vary } from "./geometry";
import { paper } from "./palette";
import type { Stack } from "./layout";

const tint = new Color();
/** cartons are never all the same shade */
export function shade(mesh: InstancedMesh, count: number, seed = 0) {
  for (let i = 0; i < count; i++) mesh.setColorAt(i, tint.setScalar(0.93 + 0.12 * vary(i + seed)));
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/** Cartons that stand still, drawn in one call. */
export function Boxes({ items, seed = 0, shadows = true }: { items: Stack[]; seed?: number; shadows?: boolean }) {
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach(({ at, size, turn }, i) => mesh.setMatrixAt(i, pose(...at, turn, ...size)));
    mesh.instanceMatrix.needsUpdate = true;
    shade(mesh, items.length, seed);
    mesh.computeBoundingSphere();
  }, [items, seed]);
  return <instancedMesh ref={ref} args={[carton, paper, items.length]} castShadow={shadows} receiveShadow />;
}
