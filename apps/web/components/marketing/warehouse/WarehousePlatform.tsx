"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { ExtrudeGeometry, type InstancedMesh, Path, RingGeometry, Shape } from "three";
import { box, join, type Part, pose, round, tube } from "./geometry";
import { LIFT_SIZE, PALLETS, PLATFORM, ROBOTS, type V3 } from "./layout";
import { C } from "./colors";
import { floorMaterial, matte, metal, rimMaterial, softShadow } from "./palette";

const { width, depth, height, radius } = PLATFORM;

/** outline of the base; the shape is drawn flat, its y becomes -z */
function outline(w: number, d: number, r: number) {
  const s = new Shape();
  const x = w / 2;
  const y = d / 2;
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** the base, with real openings in the floor for the two lifts */
function baseGeometry() {
  const shape = outline(width, depth, radius);
  for (const { lift } of Object.values(ROBOTS)) {
    const h = LIFT_SIZE / 2;
    const hole = new Path();
    hole.moveTo(lift[0] - h, -lift[1] - h);
    hole.lineTo(lift[0] - h, -lift[1] + h).lineTo(lift[0] + h, -lift[1] + h).lineTo(lift[0] + h, -lift[1] - h).closePath();
    shape.holes.push(hole);
  }
  const g = new ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 14 });
  return g.rotateX(-Math.PI / 2).translate(0, -height, 0);
}

/** The kerb: one block after the other around the edge. */
function kerb() {
  const path = outline(width - 0.5, depth - 0.5, radius - 0.25);
  const length = path.getLength();
  const count = Math.round(length / 1.14);
  return Array.from({ length: count }, (_, i) => {
    const p = path.getPointAt((i + 0.5) / count);
    const t = path.getTangentAt((i + 0.5) / count);
    return { x: p.x, z: -p.y, turn: Math.atan2(t.y, t.x), size: length / count - 0.05 };
  });
}

/** lanes, a turning circle, and the frames around the hatches */
function markings() {
  const parts: Part[] = [];
  const strip = (x: number, z: number, w: number, d: number, color: string = C.white) => parts.push({ shape: box(w, 0.012, d), color, at: [x, 0.008, z] });
  const bow = (x: number, z: number, from: number, r = 1) => parts.push({ shape: new RingGeometry(r - 0.045, r + 0.045, 20, 1, from, Math.PI / 2), color: C.white, at: [x, 0.012, z], turn: [-Math.PI / 2, 0, 0] });
  // the lane between the racks and the belt, turning towards the front
  for (const [x, end] of [[-6.05, 2.6], [-5.55, 2.1]] as const) {
    strip(x, (-6 + end) / 2, 0.09, end + 6);
  }
  bow(-5.05, 2.6, Math.PI, 1);
  bow(-5.05, 2.1, Math.PI, 0.5);
  strip(-3.8, 3.6, 2.5, 0.09);
  strip(-4.55, 2.6, 1, 0.09);
  // the lane along the dashboard
  strip(1.6, -5.35, 11.2, 0.09);
  strip(1.6, -4.85, 11.2, 0.09);
  // front loading bay
  strip(3.9, 5.55, 5.6, 0.07);
  // safety ring around each robot
  for (const { base } of Object.values(ROBOTS)) parts.push({ shape: new RingGeometry(1.16, 1.25, 48), color: C.primary, at: [base[0], 0.012, base[1]], turn: [-Math.PI / 2, 0, 0] });
  return parts;
}

function hatches() {
  const parts: Part[] = [];
  for (const { lift } of Object.values(ROBOTS)) {
    const s = LIFT_SIZE + 0.16;
    for (const side of [-1, 1]) {
      parts.push({ shape: round(s, 0.1, 0.16, 0.03), color: C.primary, at: [lift[0], 0.03, lift[1] + (side * (s - 0.02)) / 2] });
      parts.push({ shape: round(0.16, 0.1, s, 0.03), color: C.primary, at: [lift[0] + (side * (s - 0.02)) / 2, 0.03, lift[1]] });
    }
  }
  return parts;
}

function pallets() {
  const parts: Part[] = [];
  for (const { at, size } of PALLETS) {
    const [w, d] = size;
    for (let i = 0; i < 5; i++) parts.push({ shape: round(w, 0.06, d / 6.2, 0.02), color: i % 2 ? C.woodDark : C.wood, at: [at[0], 0.23, at[1] - d / 2 + d / 12 + (i * (d - d / 6)) / 4] });
    for (const x of [-1, 0, 1]) parts.push({ shape: round(0.16, 0.18, d, 0.02), color: C.woodDark, at: [at[0] + x * (w / 2 - 0.09), 0.11, at[1]] });
  }
  return parts;
}

/** low metal fences between the working areas */
function fences(lite: boolean) {
  const parts: Part[] = [];
  const fence = (from: [number, number], to: [number, number]) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const turn = -Math.atan2(to[1] - from[1], to[0] - from[0]);
    const mid: V3 = [(from[0] + to[0]) / 2, 0, (from[1] + to[1]) / 2];
    for (const y of [0.2, 0.98]) parts.push({ shape: round(length, 0.06, 0.06, 0.028), color: C.steel, at: [mid[0], y, mid[2]], turn: [0, turn, 0] });
    const bars = Math.round(length / (lite ? 0.7 : 0.26));
    for (let i = 0; i <= bars; i++) {
      const k = i / bars;
      const post = i === 0 || i === bars;
      parts.push({ shape: tube(post ? 0.045 : 0.018, post ? 1.04 : 0.8, post ? 12 : 6), color: C.steel, at: [from[0] + (to[0] - from[0]) * k, post ? 0.52 : 0.59, from[1] + (to[1] - from[1]) * k] });
    }
  };
  fence([-7.6, 3.95], [-5.2, 3.95]);
  fence([7.75, -4.2], [7.75, -1.7]);
  fence([7.75, -1.45], [7.75, 1.05]);
  fence([3.3, 6.75], [5.3, 6.75]);
  fence([5.5, 6.75], [7.3, 6.75]);
  return parts;
}

export function WarehousePlatform({ lite }: { lite: boolean }) {
  const base = useMemo(() => baseGeometry(), []);
  const flat = useMemo(() => join([...markings(), ...hatches(), ...pallets()]), []);
  const rails = useMemo(() => join(fences(lite)), [lite]);
  const blocks = useMemo(() => kerb(), []);
  const block = useMemo(() => join([{ shape: round(1, 0.42, 0.62, 0.07), color: C.kerb }, { shape: round(0.62, 0.05, 0.26, 0.02), color: C.soft, at: [0, 0.205, 0] }]), []);
  const shadow = useMemo(() => softShadow(), []);
  const ref = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    blocks.forEach((b, i) => mesh.setMatrixAt(i, pose(b.x, 0.1, b.z, b.turn, b.size, 1, 1)));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [blocks]);
  return (
    <group>
      <mesh geometry={base} material={[floorMaterial, rimMaterial]} receiveShadow />
      <mesh geometry={flat} material={matte} receiveShadow castShadow />
      <mesh geometry={rails} material={metal} castShadow />
      <instancedMesh ref={ref} args={[block, matte, blocks.length]} castShadow receiveShadow />
      <mesh position={[0.9, -height - 0.02, 0.6]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
        <planeGeometry args={[width * 1.34, depth * 1.38]} />
        <meshBasicMaterial map={shadow} transparent depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}
