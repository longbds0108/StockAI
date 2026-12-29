"use client";

import { Environment, Lightformer } from "@react-three/drei";
import { C } from "./palette";

/** Daylight from the back left with soft shadows. The reflections come from a few lit areas, not from a downloaded picture. */
export function WarehouseLighting({ lite }: { lite: boolean }) {
  const size = lite ? 1024 : 2048;
  return (
    <>
      <ambientLight intensity={0.55} />
      <directionalLight position={[-8, 17, 9]} intensity={2.5} color="#fff6ef" castShadow shadow-mapSize={[size, size]} shadow-bias={-0.0004} shadow-normalBias={0.03} shadow-radius={4} shadow-camera-left={-14} shadow-camera-right={14} shadow-camera-top={14} shadow-camera-bottom={-14} shadow-camera-near={1} shadow-camera-far={45} />
      <directionalLight position={[14, 9, 6]} intensity={0.6} color={C.blush} />
      <Environment resolution={64} frames={1}>
        <Lightformer intensity={1.6} position={[0, 12, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[24, 24, 1]} />
        <Lightformer intensity={1.2} position={[-12, 5, 8]} rotation={[0, Math.PI / 2, 0]} scale={[14, 8, 1]} />
        <Lightformer intensity={0.6} color={C.blush} position={[12, 4, 10]} rotation={[0, -Math.PI / 2, 0]} scale={[14, 6, 1]} />
      </Environment>
    </>
  );
}
