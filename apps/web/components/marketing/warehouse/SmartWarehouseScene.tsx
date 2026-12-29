"use client";

import { useEffect, useRef, useState } from "react";
import { PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { MathUtils, NeutralToneMapping, type OrthographicCamera } from "three";
import { ClockProvider, SceneClock, useSceneClock } from "./clock";
import { ConveyorBelt } from "./ConveyorBelt";
import { MovingPackages } from "./MovingPackages";
import { RoboticArm } from "./RoboticArm";
import { ScannerGate } from "./ScannerGate";
import { ShippingContainers } from "./ShippingContainers";
import { StorageShelves } from "./StorageShelves";
import { type DashboardText, WarehouseDashboard } from "./WarehouseDashboard";
import { WarehouseLighting } from "./WarehouseLighting";
import { WarehousePlatform } from "./WarehousePlatform";

/** what has to fit into the picture, in units: the whole base and the tops of racks and dashboard */
const FRAME = { width: 23.6, height: 19.4 };
const LOOK_AT = { x: 0, y: 1.25, z: 0 };
const DISTANCE = 40;
const AZIMUTH = Math.PI / 4;
const ELEVATION = MathUtils.degToRad(38);

/** Moves the time on, before anything else reads it. */
function Tick({ onReady }: { onReady: () => void }) {
  const clock = useSceneClock();
  const frames = useRef(0);
  useFrame((_, delta) => {
    clock.advance(delta);
    // the first frame has been painted when the third one starts
    if (++frames.current === 3) onReady();
  }, -1);
  return null;
}

/** Isometric view that always shows everything, and gives way a little to the mouse. */
function Camera() {
  const pointer = useRef({ x: 0, y: 0 });
  const now = useRef({ x: 0, y: 0 });
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const move = (e: PointerEvent) => {
      pointer.current = { x: (e.clientX / window.innerWidth) * 2 - 1, y: (e.clientY / window.innerHeight) * 2 - 1 };
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);
  useFrame(({ camera: any, size }, delta) => {
    const camera = any as OrthographicCamera;
    now.current.x = MathUtils.damp(now.current.x, pointer.current.x, 2.5, delta);
    now.current.y = MathUtils.damp(now.current.y, pointer.current.y, 2.5, delta);
    const a = AZIMUTH - now.current.x * 0.045;
    const e = ELEVATION + now.current.y * 0.025;
    camera.position.set(LOOK_AT.x + DISTANCE * Math.cos(e) * Math.sin(a), LOOK_AT.y + DISTANCE * Math.sin(e), LOOK_AT.z + DISTANCE * Math.cos(e) * Math.cos(a));
    camera.lookAt(LOOK_AT.x, LOOK_AT.y, LOOK_AT.z);
    const zoom = Math.min(size.width / FRAME.width, size.height / FRAME.height);
    if (Math.abs(camera.zoom - zoom) > 0.001) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
    }
  });
  return null;
}

type Props = { text: DashboardText; /** false stops the time and the drawing */ running: boolean; /** fewer things and pixels, for phones */ lite: boolean; onReady: () => void; onLost: () => void };

/** The miniature warehouse. Decoration: it takes no clicks, and the page works the same without it. */
export default function SmartWarehouseScene({ text, running, lite, onReady, onLost }: Props) {
  const [clock] = useState(() => new SceneClock());
  const [slow, setSlow] = useState(false);
  return (
    <Canvas
      orthographic
      shadows="percentage"
      frameloop={running ? "always" : "never"}
      dpr={[1, slow ? 1.25 : 2]}
      camera={{ position: [22, 26, 22], near: 1, far: 90, zoom: 30 }}
      gl={{ alpha: true, antialias: true, powerPreference: "high-performance", toneMapping: NeutralToneMapping, toneMappingExposure: 1 }}
      style={{ pointerEvents: "none" }}
      onCreated={({ gl }) => gl.domElement.addEventListener("webglcontextlost", onLost, { once: true })}
    >
      {/* fewer pixels while the graphics card cannot keep up; after three changes of mind it stays with fewer */}
      <PerformanceMonitor flipflops={3} onDecline={() => setSlow(true)} onIncline={() => setSlow(false)} onFallback={() => setSlow(true)} />
      <ClockProvider value={clock}>
        <Tick onReady={onReady} />
        <Camera />
        <WarehouseLighting lite={lite} />
        <group dispose={null}>
          <WarehousePlatform lite={lite} />
          <StorageShelves lite={lite} />
          <WarehouseDashboard text={text} />
          <ConveyorBelt lite={lite} />
          <MovingPackages />
          <ScannerGate index={0} />
          <ScannerGate index={1} />
          <RoboticArm id="loader" />
          <RoboticArm id="unloader" />
          <ShippingContainers lite={lite} />
        </group>
      </ClockProvider>
    </Canvas>
  );
}
