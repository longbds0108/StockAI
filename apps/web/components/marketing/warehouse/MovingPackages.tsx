"use client";

import { useLayoutEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { InstancedMesh, Mesh } from "three";
import { shade } from "./Boxes";
import { useSceneClock } from "./clock";
import { carton, HIDDEN, join, pose, round } from "./geometry";
import { BELT, BELT_LENGTH, beltAt, type BeltPose, CARRIED, type GripperPose, gripperAt, isLoaded, LIFT_SIZE, liftAt, phaseOf, placeDistance, PLACES, ramp, type RobotId, ROBOTS, THROUGH } from "./layout";
import { C } from "./colors";
import { matte, paper } from "./palette";

const IDS: RobotId[] = ["loader", "unloader"];
const plate = join([{ shape: round(LIFT_SIZE - 0.06, 0.08, LIFT_SIZE - 0.06, 0.02), color: C.slate }]);

/** Every carton that moves: on the belt, in a gripper, or on a lift. A box is drawn once; whoever holds it says where. */
export function MovingPackages() {
  const clock = useSceneClock();
  const ref = useRef<InstancedMesh>(null);
  const plates = useRef<(Mesh | null)[]>([]);
  const at = useRef<BeltPose>({ x: 0, z: 0, heading: 0 });
  const grip = useRef<GripperPose>({ x: 0, y: 0, z: 0, open: 1, holding: false });
  const count = PLACES + IDS.length * 2;
  useLayoutEffect(() => {
    if (ref.current) shade(ref.current, count, 40);
  }, [count]);
  useFrame(() => {
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < PLACES; i++) {
      const s = placeDistance(i, clock.time);
      if (!isLoaded(i, s)) {
        mesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      const p = beltAt(s, at.current);
      const [w, h, d] = i % 2 ? CARRIED : THROUGH[(i / 2) % THROUGH.length]!;
      // boxes begin inside the first scanner and end inside the container: nobody sees them come and go
      const k = i % 2 ? 1 : Math.max(0.001, ramp(s, 0.1, 0.55) * (1 - ramp(s, BELT_LENGTH - 0.5, BELT_LENGTH - 0.05)));
      mesh.setMatrixAt(i, pose(p.x, BELT.y, p.z, p.heading, w * k, h * k, d * k));
    }
    IDS.forEach((id, n) => {
      const phase = phaseOf(id, clock.time);
      const g = gripperAt(id, phase, grip.current);
      const lift = liftAt(id, phase);
      const [x, z] = ROBOTS[id].lift;
      mesh.setMatrixAt(PLACES + n * 2, g.holding ? pose(g.x, g.y - CARRIED[1], g.z, 0, ...CARRIED) : HIDDEN);
      mesh.setMatrixAt(PLACES + n * 2 + 1, lift.loaded && !g.holding ? pose(x, lift.y + 0.06, z, 0, ...CARRIED) : HIDDEN);
      plates.current[n]?.position.setY(lift.y + 0.02);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      <instancedMesh ref={ref} args={[carton, paper, count]} castShadow receiveShadow frustumCulled={false} />
      {IDS.map((id, n) => (
        <mesh key={id} ref={(m) => { plates.current[n] = m; }} geometry={plate} material={matte} position={[ROBOTS[id].lift[0], 0, ROBOTS[id].lift[1]]} receiveShadow />
      ))}
    </group>
  );
}
