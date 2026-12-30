import { Component, type ReactNode, useRef } from "react";
import { PerformanceMonitor } from "@react-three/drei";
import { createRoot, extend, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { ClockProvider, SceneClock, useSceneClock } from "./clock";
import { ConveyorBelt } from "./ConveyorBelt";
import { MovingPackages } from "./MovingPackages";
import { RoboticArm } from "./RoboticArm";
import { ScannerGate } from "./ScannerGate";
import { ShippingContainers } from "./ShippingContainers";
import { StorageShelves } from "./StorageShelves";
import { WarehouseDashboard } from "./WarehouseDashboard";
import { WarehouseLighting } from "./WarehouseLighting";
import { WarehousePlatform } from "./WarehousePlatform";

/** what has to fit into the picture, in units: the whole base and the tops of racks and dashboard */
const FRAME = { width: 23.6, height: 19.4 };
const LOOK_AT = { x: 0, y: 1.25, z: 0 };
const DISTANCE = 40;
const AZIMUTH = Math.PI / 4;
const ELEVATION = THREE.MathUtils.degToRad(38);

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

type Pointer = { x: number; y: number };

/** Isometric view that always shows everything, and gives way a little to the mouse. */
function Camera({ pointer }: { pointer: Pointer }) {
  const now = useRef({ x: 0, y: 0 });
  useFrame(({ camera: any, size }, delta) => {
    const camera = any as THREE.OrthographicCamera;
    now.current.x = THREE.MathUtils.damp(now.current.x, pointer.x, 2.5, delta);
    now.current.y = THREE.MathUtils.damp(now.current.y, pointer.y, 2.5, delta);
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

class Boundary extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export type SceneSize = { width: number; height: number; /** device pixels for one CSS pixel */ ratio: number };
export type SceneOptions = { screen: ImageBitmap; size: SceneSize; /** false stops the time and the drawing */ running: boolean; /** fewer things and pixels, for phones */ lite: boolean };
export type Scene = { resize: (size: SceneSize) => void; run: (on: boolean) => void; look: (x: number, y: number) => void; stop: () => void };

const sharp = (ratio: number, most: number) => Math.min(Math.max(1, ratio), most);

/**
 * Builds the miniature warehouse on a canvas, in the page or in a worker. Decoration: it takes no clicks, and the page
 * works the same without it. Throws where WebGL is missing or only imitated in software.
 */
export async function buildScene(canvas: HTMLCanvasElement | OffscreenCanvas, { screen, size, running, lite }: SceneOptions, onReady: () => void, onLost: () => void): Promise<Scene> {
  extend(THREE as never);
  const clock = new SceneClock();
  const pointer: Pointer = { x: 0, y: 0 };
  const ratio = { now: size.ratio, most: 2 };
  canvas.addEventListener("webglcontextlost", onLost, { once: true });
  const root = createRoot(canvas);
  await root.configure({
    orthographic: true,
    shadows: "percentage",
    frameloop: running ? "always" : "never",
    size: { width: size.width, height: size.height, top: 0, left: 0 },
    dpr: sharp(ratio.now, ratio.most),
    camera: { position: [22, 26, 22], near: 1, far: 90, zoom: 30 },
    gl: { alpha: true, antialias: true, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1 },
  });
  const allow = (most: number) => {
    ratio.most = most;
    store.getState().setDpr(sharp(ratio.now, most));
  };
  const store = root.render(
    <Boundary onFail={onLost}>
      {/* fewer pixels while the graphics card cannot keep up; after three changes of mind it stays with fewer */}
      <PerformanceMonitor flipflops={3} onDecline={() => allow(1.25)} onIncline={() => allow(2)} onFallback={() => allow(1.25)} />
      <ClockProvider value={clock}>
        <Tick onReady={onReady} />
        <Camera pointer={pointer} />
        <WarehouseLighting lite={lite} />
        <group dispose={null}>
          <WarehousePlatform lite={lite} />
          <StorageShelves lite={lite} />
          <WarehouseDashboard screen={screen} />
          <ConveyorBelt lite={lite} />
          <MovingPackages />
          <ScannerGate index={0} />
          <ScannerGate index={1} />
          <RoboticArm id="loader" />
          <RoboticArm id="unloader" />
          <ShippingContainers lite={lite} />
        </group>
      </ClockProvider>
    </Boundary>,
  );
  return {
    resize(next) {
      ratio.now = next.ratio;
      store.getState().setDpr(sharp(next.ratio, ratio.most));
      store.getState().setSize(next.width, next.height);
    },
    run: (on) => store.getState().setFrameloop(on ? "always" : "never"),
    look: (x, y) => void Object.assign(pointer, { x, y }),
    stop: () => root.unmount(),
  };
}
