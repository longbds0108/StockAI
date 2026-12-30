"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import { useSceneClock } from "./clock";
import { box, join, round, tube } from "./geometry";
import { CARRIED, type GripperPose, gripperAt, phaseOf, type RobotId, ROBOTS } from "./layout";
import { C } from "./colors";
import { matte } from "./palette";

const SHOULDER = 1.62;
const LOWER = 2.05;
const UPPER = 1.95;
/** from the wrist joint down to the top of the box */
const TOOL = 0.62;
const FLAT: [number, number, number] = [Math.PI / 2, 0, 0];

function parts() {
  const base = join([
    { shape: round(1.9, 0.62, 1.9, 0.16, 3), color: C.primary, at: [0, 0.33, 0] },
    { shape: round(2, 0.12, 2, 0.05), color: C.ink, at: [0, 0.07, 0] },
    { shape: tube(0.84, 0.2, 40, 0.78), color: C.deep, at: [0, 0.73, 0] },
    // the small control panel at the foot, towards the viewer
    { shape: round(1.1, 0.4, 0.1, 0.04), color: C.ink, at: [0, 0.38, 0.93], turn: [-0.1, 0, 0] },
    ...[0.1, 0.02, -0.06].map((y, i) => ({ shape: box([0.5, 0.36, 0.44][i]!, 0.028, 0.02), color: C.white, at: [-0.2 - [0, 0.07, 0.03][i]!, 0.38 + y, 0.99] as [number, number, number] })),
    { shape: tube(0.05, 0.05, 16), color: C.success, at: [0.36, 0.46, 0.98], turn: FLAT },
    { shape: tube(0.05, 0.05, 16), color: C.soft, at: [0.36, 0.31, 0.99], turn: FLAT },
    { shape: round(0.1, 0.34, 0.9, 0.04), color: C.ink, at: [0.93, 0.38, 0], turn: [0, 0, 0.06] },
  ]);
  // turns about the vertical axis
  const turret = join([
    { shape: tube(0.66, 0.24, 40, 0.6), color: C.slate, at: [0, 0.94, 0] },
    { shape: round(0.62, 0.86, 0.2, 0.09, 3), color: C.primary, at: [0, 1.4, 0.33] },
    { shape: round(0.62, 0.86, 0.2, 0.09, 3), color: C.primary, at: [0, 1.4, -0.33] },
    { shape: tube(0.25, 0.96, 28), color: C.ink, at: [0, SHOULDER, 0], turn: FLAT },
    { shape: tube(0.13, 1.02, 20), color: C.steel, at: [0, SHOULDER, 0], turn: FLAT },
  ]);
  const lower = join([
    { shape: round(LOWER + 0.3, 0.36, 0.34, 0.12, 3), color: C.primary, at: [LOWER / 2, 0, 0] },
    { shape: round(LOWER - 0.7, 0.12, 0.36, 0.05), color: C.deep, at: [LOWER / 2, 0, 0] },
    { shape: tube(0.27, 0.54, 28), color: C.ink, at: [LOWER, 0, 0], turn: FLAT },
    { shape: tube(0.13, 0.6, 20), color: C.steel, at: [LOWER, 0, 0], turn: FLAT },
  ]);
  const upper = join([
    { shape: round(UPPER + 0.1, 0.27, 0.26, 0.1, 3), color: C.primary, at: [UPPER / 2, 0, 0] },
    { shape: round(0.66, 0.36, 0.34, 0.1, 3), color: C.slate, at: [0.34, 0.03, 0] },
    { shape: tube(0.2, 0.4, 24), color: C.ink, at: [UPPER, 0, 0], turn: FLAT },
  ]);
  const hand = join([
    { shape: tube(0.12, 0.34, 20), color: C.steel, at: [0, -0.24, 0] },
    { shape: round(0.4, 0.16, 1.16, 0.05), color: C.ink, at: [0, -0.46, 0] },
    { shape: round(0.34, 0.06, 0.6, 0.02), color: C.body, at: [0, -0.57, 0] },
  ]);
  const finger = join([
    { shape: round(0.34, 0.5, 0.07, 0.03), color: C.slate, at: [0, -0.24, 0] },
    { shape: round(0.3, 0.2, 0.05, 0.02), color: C.soft, at: [0, -0.4, 0] },
  ]);
  return { base, turret, lower, upper, hand, finger };
}

/** One robot. The timetable says where the gripper has to be; the angles of the joints are calculated from that. */
export function RoboticArm({ id }: { id: RobotId }) {
  const clock = useSceneClock();
  const g = useMemo(() => parts(), []);
  const [x, z] = ROBOTS[id].base;
  const turret = useRef<Group>(null);
  const shoulder = useRef<Group>(null);
  const elbow = useRef<Group>(null);
  const wrist = useRef<Group>(null);
  const hand = useRef<Group>(null);
  const left = useRef<Group>(null);
  const right = useRef<Group>(null);
  const target = useRef<GripperPose>({ x: 0, y: 0, z: 0, open: 1, holding: false });
  useFrame(() => {
    const t = gripperAt(id, phaseOf(id, clock.time), target.current);
    const reach = Math.hypot(t.x - x, t.z - z);
    const rise = t.y + TOOL - SHOULDER;
    const turn = -Math.atan2(t.z - z, t.x - x);
    // two links and the way between their ends: the law of cosines gives both angles
    const far = Math.min(LOWER + UPPER - 0.001, Math.hypot(reach, rise));
    const bend = Math.acos((far * far - LOWER * LOWER - UPPER * UPPER) / (2 * LOWER * UPPER));
    const raise = Math.atan2(rise, reach) + Math.atan2(UPPER * Math.sin(bend), LOWER + UPPER * Math.cos(bend));
    turret.current?.rotation.set(0, turn, 0);
    shoulder.current?.rotation.set(0, 0, raise);
    elbow.current?.rotation.set(0, 0, -bend);
    // the hand always hangs straight down and keeps the direction of the box
    wrist.current?.rotation.set(0, 0, bend - raise);
    hand.current?.rotation.set(0, -turn, 0);
    const spread = CARRIED[2] / 2 + 0.035 + 0.13 * t.open;
    left.current?.position.setZ(spread);
    right.current?.position.setZ(-spread);
  });
  return (
    <group position={[x, 0, z]}>
      <mesh geometry={g.base} material={matte} castShadow receiveShadow />
      <group ref={turret}>
        <mesh geometry={g.turret} material={matte} castShadow receiveShadow />
        <group ref={shoulder} position={[0, SHOULDER, 0]}>
          <mesh geometry={g.lower} material={matte} castShadow receiveShadow />
          <group ref={elbow} position={[LOWER, 0, 0]}>
            <mesh geometry={g.upper} material={matte} castShadow receiveShadow />
            <group ref={wrist} position={[UPPER, 0, 0]}>
              <group ref={hand}>
                <mesh geometry={g.hand} material={matte} castShadow />
                <group ref={left} position={[0, -0.5, 0.5]}><mesh geometry={g.finger} material={matte} castShadow /></group>
                <group ref={right} position={[0, -0.5, -0.5]}><mesh geometry={g.finger} material={matte} castShadow /></group>
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}
