"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { BufferAttribute, BufferGeometry, type InstancedMesh } from "three";
import { useSceneClock } from "./clock";
import { box, join, type Part, pose, round, tube } from "./geometry";
import { BELT, BELT_LENGTH, beltAt, type BeltPose, SPEED } from "./layout";
import { C } from "./colors";
import { matte, metal } from "./palette";

const HALF = BELT.width / 2;
const THICK = 0.09;

/** A beam with a rectangular section that follows the belt, `side` away from its middle. */
function beam(side: number, y: number, w: number, h: number) {
  const steps = 240;
  const at: BeltPose = { x: 0, z: 0, heading: 0 };
  const positions: number[] = [];
  const index: number[] = [];
  // four faces with their own corners, so that the edges stay sharp
  const corners: [number, number][] = [[-w / 2, h / 2], [w / 2, h / 2], [w / 2, -h / 2], [-w / 2, -h / 2]];
  for (let face = 0; face < 4; face++) {
    const first = positions.length / 3;
    for (let i = 0; i <= steps; i++) {
      beltAt((i / steps) * BELT_LENGTH, at);
      const nx = Math.sin(at.heading);
      const nz = Math.cos(at.heading);
      for (const [s, up] of [corners[face]!, corners[(face + 1) % 4]!]) positions.push(at.x + nx * (side + s), y + up, at.z + nz * (side + s));
      if (i < steps) {
        const a = first + i * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function legs(lite: boolean) {
  const parts: Part[] = [];
  const at: BeltPose = { x: 0, z: 0, heading: 0 };
  const count = lite ? 11 : 17;
  for (let i = 0; i < count; i++) {
    beltAt(((i + 0.5) / count) * BELT_LENGTH, at);
    const turn: [number, number, number] = [0, at.heading, 0];
    for (const side of [-1, 1]) {
      const x = at.x + Math.sin(at.heading) * side * (HALF - 0.04);
      const z = at.z + Math.cos(at.heading) * side * (HALF - 0.04);
      parts.push({ shape: tube(0.055, BELT.y - 0.2, 12), color: C.steel, at: [x, (BELT.y - 0.2) / 2, z] });
      parts.push({ shape: round(0.26, 0.06, 0.26, 0.025), color: C.slate, at: [x, 0.03, z], turn });
    }
    parts.push({ shape: round(0.06, 0.06, BELT.width - 0.1, 0.025), color: C.steel, at: [at.x, 0.42, at.z], turn });
  }
  return parts;
}

/** The belt: many short slats that travel along the S, on a frame with legs. */
export function ConveyorBelt({ lite }: { lite: boolean }) {
  const clock = useSceneClock();
  const slats = useRef<InstancedMesh>(null);
  const count = Math.round(BELT_LENGTH / (lite ? 0.3 : 0.23));
  const pitch = BELT_LENGTH / count;
  const slat = useMemo(() => join([{ shape: round(pitch - 0.035, THICK, BELT.width - 0.12, 0.03, 1), color: C.primary }, { shape: box(pitch * 0.28, 0.012, BELT.width - 0.3), color: C.soft, at: [0, THICK / 2, 0] }]), [pitch]);
  const rails = useMemo(
    () => join([
      { shape: beam(HALF, BELT.y - 0.05, 0.1, 0.3), color: C.deep },
      { shape: beam(-HALF, BELT.y - 0.05, 0.1, 0.3), color: C.deep },
      { shape: beam(0, BELT.y - 0.17, BELT.width - 0.14, 0.05), color: C.ink },
    ]),
    [],
  );
  const stand = useMemo(() => join(legs(lite)), [lite]);
  const at = useRef<BeltPose>({ x: 0, z: 0, heading: 0 });
  useFrame(() => {
    const mesh = slats.current;
    if (!mesh) return;
    const shift = (clock.time * SPEED) % pitch;
    for (let i = 0; i < count; i++) {
      const p = beltAt(i * pitch + shift, at.current);
      mesh.setMatrixAt(i, pose(p.x, BELT.y - THICK / 2, p.z, p.heading));
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      <mesh geometry={rails} material={matte} castShadow receiveShadow />
      <mesh geometry={stand} material={metal} castShadow receiveShadow />
      <instancedMesh ref={slats} args={[slat, matte, count]} receiveShadow frustumCulled={false} />
    </group>
  );
}
