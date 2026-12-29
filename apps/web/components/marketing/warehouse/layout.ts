import { CatmullRomCurve3, Vector3 } from "three";

/**
 * Where everything in the miniature warehouse stands, and when it moves. One unit is about half a metre; the floor is y = 0.
 * x runs down to the right of the picture, z down to the left. Every movement is a function of one time, so that a box
 * leaves the belt in the same instant in which a gripper takes it.
 */
export type V3 = [number, number, number];

export const PLATFORM = { width: 17.6, depth: 15.2, height: 1.1, radius: 1.7 };
export const BELT = { y: 1.15, width: 1.24 };
const TURN = 1.9;

/* ---------- The belt: three lanes joined by two wide turns, an S ---------- */
function beltPoints() {
  const points: Vector3[] = [];
  const line = (x1: number, x2: number, z: number) => {
    const n = Math.round(Math.abs(x2 - x1) / 0.5);
    for (let i = 0; i <= n; i++) points.push(new Vector3(x1 + ((x2 - x1) * i) / n, BELT.y, z));
  };
  const turn = (cx: number, cz: number, direction: 1 | -1) => {
    for (let i = 1; i < 12; i++) {
      const a = -Math.PI / 2 + (direction * Math.PI * i) / 12;
      points.push(new Vector3(cx + TURN * Math.cos(a), BELT.y, cz + TURN * Math.sin(a)));
    }
  };
  line(-4.4, 4.5, -3.4);
  turn(4.5, -1.5, 1);
  line(4.5, -0.5, 0.4);
  turn(-0.5, 2.3, -1);
  line(-0.5, 6.2, 4.2);
  return points;
}
export const beltCurve = new CatmullRomCurve3(beltPoints(), false, "centripetal");
beltCurve.arcLengthDivisions = 800;
export const BELT_LENGTH = beltCurve.getLength();

// position and heading, read from a table: the curve itself is too slow to ask 170 times per frame
const STEPS = 900;
const TABLE = new Float32Array((STEPS + 1) * 3);
{
  let heading = 0;
  for (let i = 0; i <= STEPS; i++) {
    const p = beltCurve.getPointAt(i / STEPS);
    const t = beltCurve.getTangentAt(i / STEPS);
    let a = Math.atan2(-t.z, t.x);
    // no jump from +180° to -180° between two neighbours
    while (a - heading > Math.PI) a -= 2 * Math.PI;
    while (a - heading < -Math.PI) a += 2 * Math.PI;
    heading = a;
    TABLE.set([p.x, p.z, a], i * 3);
  }
}
export type BeltPose = { x: number; z: number; heading: number };
export function beltAt(distance: number, out: BeltPose): BeltPose {
  const f = Math.min(1, Math.max(0, distance / BELT_LENGTH)) * STEPS;
  const i = Math.min(STEPS - 1, Math.floor(f));
  const k = f - i;
  const read = (n: number) => TABLE[i * 3 + n]! * (1 - k) + TABLE[(i + 1) * 3 + n]! * k;
  out.x = read(0);
  out.z = read(1);
  out.heading = read(2);
  return out;
}
/** how far along the belt the point nearest to (x, z) is */
function distanceAt(x: number, z: number) {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i <= STEPS; i++) {
    const d = (TABLE[i * 3]! - x) ** 2 + (TABLE[i * 3 + 1]! - z) ** 2;
    if (d < least) [least, best] = [d, i];
  }
  return (best / STEPS) * BELT_LENGTH;
}

/* ---------- Timetable ---------- */
export const SPEED = 0.95;
/** places on the belt; every second one is empty until the first robot fills it, and again after the second robot */
export const PLACES = 8;
export const GAP = BELT_LENGTH / PLACES;
/** seconds between two boxes for the same robot */
export const CYCLE = (2 * GAP) / SPEED;
/** how far a box travels in one robot cycle */
const PER_CYCLE = 2 * GAP;

export const SCANNERS = [
  { x: -3.7, z: -3.4, at: distanceAt(-3.7, -3.4), flip: false },
  { x: 4.1, z: 0.4, at: distanceAt(4.1, 0.4), flip: true },
];

/** the size of the boxes the robots carry; the others differ */
export const CARRIED: V3 = [0.84, 0.68, 0.8];
export const THROUGH: V3[] = [
  [0.95, 0.74, 0.86],
  [0.74, 0.5, 0.74],
  [0.88, 0.86, 0.78],
  [1.02, 0.56, 0.88],
];

export type RobotId = "loader" | "unloader";
type RobotSpot = { base: [number, number]; meet: number; lift: [number, number] };
/** `meet`: where on the belt gripper and box meet. `lift`: the hatch in the floor that brings boxes up or takes them down. */
export const ROBOTS: Record<RobotId, RobotSpot> = {
  loader: { base: [-3.2, -0.6], meet: distanceAt(-1.4, -3.4), lift: [-4.5, 1.8] },
  unloader: { base: [3.2, 2.3], meet: distanceAt(3.9, 4.2), lift: [0.55, 2.3] },
};
export const LIFT_SIZE = 1.24;

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** 0 to 1 through the cycle of a robot; at 0 a box is exactly at its meeting point */
export const phaseOf = (id: RobotId, time: number) => mod(SPEED * time + GAP - ROBOTS[id].meet, PER_CYCLE) / PER_CYCLE;
export const placeDistance = (place: number, time: number) => mod(SPEED * time + place * GAP, BELT_LENGTH);
/** whether there is a box on this place now */
export const isLoaded = (place: number, distance: number) => place % 2 === 0 || (distance >= ROBOTS.loader.meet && distance < ROBOTS.unloader.meet);

/* ---------- Robots: where the gripper is, and whether it holds a box ---------- */
export type GripperPose = { x: number; y: number; z: number; /** 0 closed, 1 open */ open: number; holding: boolean };
export const ease = (k: number) => {
  const c = Math.min(1, Math.max(0, k));
  return c * c * c * (c * (c * 6 - 15) + 10);
};
export const ramp = (p: number, from: number, to: number) => ease((p - from) / (to - from));

/** angle around the robot, distance from it, height of the top of the box */
type Key = { p: number; angle: number; reach: number; y: number };
const HIGH = 3.35;
const TRACK = 0.04;
const RELEASE = 0.03;
const FLOOR_TOP = CARRIED[1] + 0.06;
const BELT_TOP = BELT.y + CARRIED[1];

function polar(id: RobotId, x: number, z: number) {
  const [bx, bz] = ROBOTS[id].base;
  return { angle: Math.atan2(z - bz, x - bx), reach: Math.hypot(x - bx, z - bz) };
}
const scratch: BeltPose = { x: 0, z: 0, heading: 0 };
const meetAt = (id: RobotId, p: number) => {
  const b = beltAt(ROBOTS[id].meet + p * PER_CYCLE, scratch);
  return polar(id, b.x, b.z);
};
const key = (p: number, at: { angle: number; reach: number }, y: number): Key => ({ p, ...at, y });

// p runs from -TRACK to 1 - TRACK: the first and the last key are the same place
const KEYS: Record<RobotId, Key[]> = {
  loader: (() => {
    const lift = polar("loader", ...ROBOTS.loader.lift);
    const off = meetAt("loader", RELEASE);
    const on = meetAt("loader", -TRACK);
    return [key(RELEASE, off, BELT_TOP), key(0.11, off, HIGH), key(0.29, lift, HIGH), key(0.35, lift, HIGH), key(0.43, lift, FLOOR_TOP), key(0.48, lift, FLOOR_TOP), key(0.56, lift, HIGH), key(0.78, on, HIGH), key(0.86, on, HIGH), key(1 - TRACK, on, BELT_TOP)];
  })(),
  unloader: (() => {
    const lift = polar("unloader", ...ROBOTS.unloader.lift);
    const off = meetAt("unloader", RELEASE);
    const on = meetAt("unloader", -TRACK);
    return [key(RELEASE, off, BELT_TOP), key(0.11, off, HIGH), key(0.29, lift, HIGH), key(0.37, lift, FLOOR_TOP), key(0.42, lift, FLOOR_TOP), key(0.5, lift, HIGH), key(0.7, on, HIGH), key(0.86, on, HIGH), key(1 - TRACK, on, BELT_TOP)];
  })(),
};

export function gripperAt(id: RobotId, p: number, out: GripperPose): GripperPose {
  const [bx, bz] = ROBOTS[id].base;
  if (p <= RELEASE || p >= 1 - TRACK) {
    // moves along with the belt while the box changes hands
    const b = beltAt(ROBOTS[id].meet + (p > 0.5 ? p - 1 : p) * PER_CYCLE, scratch);
    out.x = b.x;
    out.y = BELT_TOP;
    out.z = b.z;
  } else {
    const keys = KEYS[id];
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1]!.p) i++;
    const a = keys[i]!;
    const b = keys[i + 1]!;
    const k = ramp(p, a.p, b.p);
    const angle = a.angle + (b.angle - a.angle) * k;
    const reach = a.reach + (b.reach - a.reach) * k;
    out.x = bx + reach * Math.cos(angle);
    out.y = a.y + (b.y - a.y) * k;
    out.z = bz + reach * Math.sin(angle);
  }
  if (id === "loader") {
    out.holding = p >= 0.47;
    out.open = p < 0.3 ? ramp(p, 0, RELEASE) : 1 - ramp(p, 0.44, 0.47);
  } else {
    out.holding = p < 0.4;
    out.open = p < 0.7 ? ramp(p, 0.4, 0.43) : 1 - ramp(p, 1 - TRACK, 0.998);
  }
  return out;
}

/** height of the plate in the hatch (0 is level with the floor), and whether a box stands on it */
export function liftAt(id: RobotId, p: number) {
  const DOWN = -1.02;
  if (id === "loader") {
    const y = p < 0.7 ? DOWN * ramp(p, 0.56, 0.68) : DOWN * (1 - ramp(p, 0.72, 0.86));
    return { y, loaded: p < 0.47 || p >= 0.7 };
  }
  const y = p < 0.62 ? DOWN * ramp(p, 0.48, 0.6) : DOWN * (1 - ramp(p, 0.66, 0.8));
  return { y, loaded: p >= 0.4 && p < 0.63 };
}

/* ---------- Things that stand still ---------- */
export type Stack = { at: V3; size: V3; turn?: number };
/** pallets with cartons: centre, and the boxes on them as [x, level, z, turn] */
export const PALLETS: { at: [number, number]; size: [number, number]; boxes: [number, number, number, number?][] }[] = [
  { at: [1.5, -1.5], size: [2.5, 1.55], boxes: [[-0.8, 0, -0.36], [0, 0, -0.36], [0.8, 0, -0.36], [-0.8, 0, 0.36], [0, 0, 0.36], [0.8, 0, 0.36, 0.08], [-0.8, 1, -0.36], [0, 1, -0.3, 0.12], [-0.76, 1, 0.36, -0.06], [-0.72, 2, -0.2, 0.2]] },
  { at: [6.4, 1.75], size: [1.6, 1.4], boxes: [[-0.36, 0, -0.33], [0.38, 0, -0.33], [-0.36, 0, 0.33], [0.38, 0, 0.33, 0.06], [-0.3, 1, -0.28, 0.1]] },
  { at: [0.4, 6], size: [2.4, 1.45], boxes: [[-0.76, 0, -0.34], [0.04, 0, -0.34], [0.8, 0, -0.34], [-0.76, 0, 0.36], [0.04, 0, 0.36, 0.05], [-0.7, 1, -0.3], [0.1, 1, -0.3, 0.1]] },
  { at: [-3.2, 5.7], size: [1.6, 1.5], boxes: [[-0.36, 0, -0.34], [0.4, 0, -0.34], [-0.36, 0, 0.36, 0.1]] },
];
export const LOOSE: Stack[] = [
  { at: [-4.1, 0, 4.2], size: [0.7, 0.6, 0.7], turn: 0.5 },
  { at: [2.4, 0, 6.3], size: [0.8, 0.62, 0.7], turn: -0.3 },
];
export const CONTAINERS = {
  /** the belt ends in this one */
  outbound: { at: [6.7, 4.2] as [number, number], length: 2.3, depth: 1.9, height: 2.25 },
  inbound: { at: [-6.05, 5.35] as [number, number], length: 2.9, depth: 1.9, height: 2.3 },
};
