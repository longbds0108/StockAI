"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Color, DoubleSide, type Mesh, MeshBasicMaterial, MeshStandardMaterial } from "three";
import { useSceneClock } from "./clock";
import { box, join, round, tube } from "./geometry";
import { BELT, isLoaded, placeDistance, PLACES, ramp, SCANNERS } from "./layout";
import { C } from "./colors";
import { matte } from "./palette";

const LENGTH = 1.5;
const INNER = 1.5;
const TOP = 2.55;
const WALL = 0.24;

function shell() {
  const z = INNER / 2 + WALL / 2;
  return join([
    ...[-1, 1].flatMap((s) => [
      { shape: round(LENGTH, TOP, WALL, 0.09, 3), color: C.primary, at: [0, TOP / 2, s * z] as [number, number, number] },
      { shape: round(LENGTH + 0.06, 0.16, WALL + 0.06, 0.05), color: C.ink, at: [0, 0.08, s * z] as [number, number, number] },
      // dark lining, so that the tunnel looks deep
      { shape: box(LENGTH - 0.12, TOP - 0.3, 0.02), color: C.slate, at: [0, TOP / 2, s * (INNER / 2 - 0.005)] as [number, number, number] },
    ]),
    { shape: round(LENGTH, 0.3, INNER + WALL * 2, 0.1, 3), color: C.primary, at: [0, TOP - 0.02, 0] },
    { shape: box(LENGTH - 0.12, 0.02, INNER), color: C.slate, at: [0, TOP - 0.18, 0] },
    { shape: round(LENGTH - 0.1, 0.5, INNER, 0.05), color: C.deep, at: [0, 0.27, 0] },
    // handles and vents on the side that faces the viewer
    { shape: round(0.7, 0.07, 0.07, 0.03), color: C.steel, at: [0, 1.75, z + WALL / 2 + 0.05] },
    ...[0, 1, 2].map((i) => ({ shape: box(0.6, 0.035, 0.02), color: C.deep, at: [0, 0.65 + i * 0.13, z + WALL / 2 + 0.005] as [number, number, number] })),
    { shape: tube(0.3, 0.1, 32), color: C.ink, at: [0, TOP + 0.17, 0] },
  ]);
}
const lampShape = tube(0.22, 0.34, 32, 0.17);

const WAITING = new Color(C.steel);
const WORKING = new Color(C.primary);
const DONE = new Color(C.success);

/** A tunnel over the belt. While a box is inside, a curtain of light passes over it; the lamp shows waiting, working, done. */
export function ScannerGate({ index }: { index: number }) {
  const clock = useSceneClock();
  const { x, z, at, flip } = SCANNERS[index]!;
  const geometry = useMemo(() => shell(), []);
  const [glow] = useState(() => ({
    lamp: new MeshStandardMaterial({ color: C.steel, emissive: C.steel, emissiveIntensity: 0.15, roughness: 0.35 }),
    inside: new MeshBasicMaterial({ color: C.glow, transparent: true, opacity: 0.35 }),
    sheet: new MeshBasicMaterial({ color: C.primary, transparent: true, opacity: 0, side: DoubleSide, depthWrite: false }),
  }));
  useEffect(() => () => Object.values(glow).forEach((m) => m.dispose()), [glow]);
  const sheet = useRef<Mesh>(null);
  const lamp = useRef<Mesh<typeof lampShape, MeshStandardMaterial>>(null);
  const inside = useRef<Mesh>(null);
  useFrame((_, delta) => {
    // the box that is nearest, seen along the belt: below 0 it still has to come
    let nearest = -99;
    for (let i = 0; i < PLACES; i++) {
      const s = placeDistance(i, clock.time);
      if (isLoaded(i, s) && Math.abs(s - at) < Math.abs(nearest)) nearest = s - at;
    }
    const strength = ramp(nearest, -0.95, -0.5) * (1 - ramp(nearest, 0.5, 0.95));
    const colour = Math.abs(nearest) < 0.95 ? WORKING : nearest > 0 && nearest < 2.6 ? DONE : WAITING;
    const m = lamp.current?.material;
    if (m) {
      const k = 1 - Math.exp(-delta * 7);
      m.color.lerp(colour, k);
      m.emissive.lerp(colour, k);
      m.emissiveIntensity += ((colour === WAITING ? 0.1 : 0.75) - m.emissiveIntensity) * k;
    }
    if (inside.current) (inside.current.material as MeshBasicMaterial).opacity = 0.3 + 0.55 * strength;
    if (sheet.current) {
      (sheet.current.material as MeshBasicMaterial).opacity = 0.42 * strength;
      // over the box from its front to its back
      sheet.current.position.setX((flip ? -1 : 1) * (0.55 - ramp(nearest, -0.6, 0.6) * 1.1));
    }
  });
  return (
    <group position={[x, 0, z]}>
      <mesh geometry={geometry} material={matte} castShadow receiveShadow />
      <mesh ref={lamp} geometry={lampShape} material={glow.lamp} position={[0, TOP + 0.38, 0]} castShadow />
      {/* light strips under the roof */}
      <mesh ref={inside} material={glow.inside} position={[0, TOP - 0.2, 0]}><boxGeometry args={[LENGTH - 0.3, 0.03, INNER - 0.3]} /></mesh>
      <mesh ref={sheet} material={glow.sheet} position={[0, (BELT.y + TOP - 0.2) / 2, 0]} rotation={[0, Math.PI / 2, 0]}><planeGeometry args={[INNER - 0.06, TOP - 0.2 - BELT.y]} /></mesh>
    </group>
  );
}
