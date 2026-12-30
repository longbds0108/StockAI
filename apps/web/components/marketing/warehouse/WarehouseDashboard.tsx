"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { CapsuleGeometry, CatmullRomCurve3, ExtrudeGeometry, type Group, type InstancedMesh, type Mesh, MeshStandardMaterial, Shape, SphereGeometry, SRGBColorSpace, Texture, TubeGeometry, Vector3 } from "three";
import { CATEGORIES, COLA_WEEK, FORECAST, LOW_STOCK } from "@/lib/landing/sample";
import { useSceneClock } from "./clock";
import { join, pose, ramp3, round } from "./geometry";
import type { V3 } from "./layout";
import { C } from "./colors";
import { matte } from "./palette";
import { CARDS, H, PAD, SHARES, W } from "./screen";

const FACE = 0.2;

/** The mark of the logo (components/marketing/Logo.tsx, the same points), raised from the screen. */
function mark() {
  const unit = 0.62 / 32;
  const at = (x: number, y: number): V3 => [(x - 12) * unit * (19 / 24), (12 - y) * unit * (19 / 24), 0.09];
  const stroke = (a: [number, number], b: [number, number]) => {
    const p = at(...a);
    const q = at(...b);
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    return { shape: new CapsuleGeometry((1.9 / 2) * unit * (19 / 24), length, 4, 10), color: C.white, at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 0.09] as V3, turn: [0, 0, Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.PI / 2] as V3 };
  };
  const hexagon: [number, number][] = [[12, 3.2], [19.5, 7.4], [19.5, 16.6], [12, 20.8], [4.5, 16.6], [4.5, 7.4]];
  return join([
    { shape: round(0.7, 0.7, 0.16, 0.075, 4), color: C.primary },
    ...hexagon.map((p, i) => stroke(p, hexagon[(i + 1) % 6]!)),
    stroke([8.6, 14.6], [8.6, 12.4]),
    stroke([12, 14.6], [12, 10.4]),
    stroke([15.4, 14.6], [15.4, 9.2]),
  ]);
}

function ring(from: number, to: number) {
  const s = new Shape();
  s.absarc(0, 0, 0.78, from, to, false);
  s.absarc(0, 0, 0.46, to, from, true);
  return new ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1, curveSegments: 24 });
}

function donutParts() {
  const total = CATEGORIES.reduce((n, c) => n + c.share, 0);
  let sum = 0;
  return CATEGORIES.map((c, i) => {
    const to = Math.PI / 2 - (sum / total) * 2 * Math.PI;
    sum += c.share;
    const from = Math.PI / 2 - (sum / total) * 2 * Math.PI;
    return { shape: ring(from + 0.03, to - 0.03), color: SHARES[i]! };
  });
}

const WEEK = COLA_WEEK.map((d) => ({ share: d.stock / Math.max(...COLA_WEEK.map((x) => x.stock)), expected: d.expected }));
const TARGETS = LOW_STOCK.map((x) => x.onHand / x.target);
const POINTS = (() => {
  const c = CARDS.forecast;
  const most = Math.max(...FORECAST.map((d) => d.units));
  const least = Math.min(...FORECAST.map((d) => d.units));
  return FORECAST.map((d, i) => new Vector3(c.x + 0.42 + (i * (c.w - 0.84)) / (FORECAST.length - 1), c.y - 1.85 + ((d.units - least) / (most - least)) * 0.92, FACE + 0.09));
})();

/** The big screen behind the warehouse. The panel and the charts are solid; only words and guide lines are painted on. */
export function WarehouseDashboard({ screen }: { screen: ImageBitmap }) {
  const clock = useSceneClock();
  const face = useMemo(() => {
    const map = new Texture(screen);
    map.flipY = false;
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    map.needsUpdate = true;
    return new MeshStandardMaterial({ map, emissiveMap: map, emissive: "#ffffff", emissiveIntensity: 0.42, roughness: 0.55 });
  }, [screen]);
  const g = useMemo(() => {
    return {
      body: join([
        { shape: round(W + 0.3, H + 0.3, 0.3, 0.13, 4), color: C.ink, at: [0, 0, -0.02] },
        { shape: round(W + 0.06, H + 0.06, 0.3, 0.12, 4), color: C.white, at: [0, 0, 0.04] },
        ...[-1, 1].flatMap((s) => [
          { shape: round(0.3, 1.2, 0.3, 0.06), color: C.slate, at: [s * 4.2, -H / 2 - 0.2, -0.05] as V3 },
          { shape: round(1.1, 0.14, 0.9, 0.05), color: C.slate, at: [s * 4.2, -H / 2 - 0.48, 0] as V3 },
        ]),
      ]),
      mark: mark(),
      donut: join(donutParts()),
      line: new TubeGeometry(new CatmullRomCurve3(POINTS, false, "catmullrom", 0.35), 120, 0.05, 8),
      dot: new SphereGeometry(0.12, 20, 14),
      past: join([{ shape: round(1, 1, 0.16, 0.03), color: C.primary, at: [0, 0.5, 0] }]),
      expected: join([{ shape: round(1, 1, 0.16, 0.03), color: C.soft, at: [0, 0.5, 0] }]),
      level: join([{ shape: round(1, 0.18, 0.12, 0.06, 3), color: C.primary, at: [0.5, 0, 0] }]),
      quiet: join([{ shape: round(1, 0.18, 0.12, 0.06, 3), color: C.ink, at: [0.5, 0, 0] }]),
    };
  }, []);
  const bars = useRef<(Mesh | null)[]>([]);
  const levels = useRef<(Mesh | null)[]>([]);
  const dots = useRef<InstancedMesh>(null);
  const donut = useRef<Group>(null);
  const line = useRef<Mesh>(null);
  const lineMaterial = useMemo(() => new MeshStandardMaterial({ color: C.primary, roughness: 0.45 }), []);
  useFrame(() => {
    const t = clock.time;
    bars.current.forEach((bar, i) => bar?.scale.setY(Math.max(0.05, WEEK[i]!.share * 1.18 * (0.95 + 0.05 * Math.sin(t * 0.9 + i * 0.8)))));
    levels.current.forEach((level, i) => level?.scale.setX(2.2 * TARGETS[i]! * (0.96 + 0.04 * Math.sin(t * 0.7 + i))));
    // the forecast is drawn again every twelve seconds, from today to the last day
    const drawn = ramp3((t % 12) / 3.2);
    const segments = Math.round(drawn * 120);
    line.current?.geometry.setDrawRange(0, segments * 8 * 6);
    if (dots.current) {
      POINTS.forEach((p, i) => {
        const shown = ramp3((drawn - i / (POINTS.length - 1) + 0.04) / 0.08);
        dots.current!.setMatrixAt(i, pose(p.x, p.y, p.z, 0, Math.max(0.001, shown)));
      });
      dots.current.instanceMatrix.needsUpdate = true;
    }
    donut.current?.rotation.set(0, 0, 0.16 * Math.sin(t * 0.35));
    donut.current?.position.setZ(FACE + 0.02 + 0.03 * Math.sin(t * 0.8));
  });
  const inventory = CARDS.inventory;
  const step = (inventory.w - 0.48) / WEEK.length;
  return (
    <group position={[1.9, H / 2 + 0.62, -6.35]}>
      <mesh geometry={g.body} material={matte} castShadow receiveShadow />
      <mesh material={face} position={[0, 0, FACE]} receiveShadow><planeGeometry args={[W - 0.1, H - 0.1]} /></mesh>
      <mesh geometry={g.mark} material={matte} position={[-W / 2 + PAD + 0.38, H / 2 - 0.61, FACE + 0.05]} castShadow />
      {WEEK.map((d, i) => (
        <mesh key={i} ref={(m) => { bars.current[i] = m; }} geometry={d.expected ? g.expected : g.past} material={matte} position={[inventory.x + 0.24 + step * (i + 0.5), inventory.y - 1.95, FACE + 0.08]} scale={[step * 0.62, 1, 1]} castShadow />
      ))}
      <mesh ref={line} geometry={g.line} material={lineMaterial} castShadow />
      <instancedMesh ref={dots} args={[g.dot, lineMaterial, POINTS.length]} frustumCulled={false} />
      <group ref={donut} position={[CARDS.revenue.x + 1.12, CARDS.revenue.y - 1.42, FACE + 0.02]}><mesh geometry={g.donut} material={matte} castShadow /></group>
      {TARGETS.map((_, i) => (
        <mesh key={i} ref={(m) => { levels.current[i] = m; }} geometry={i === 0 ? g.level : g.quiet} material={matte} position={[CARDS.reorder.x + 2.42, CARDS.reorder.y - 0.88 - i * 0.58, FACE + 0.05]} castShadow />
      ))}
    </group>
  );
}
