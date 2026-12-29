import * as THREE from 'three';
import { suitMaterial } from './char-materials';
import {
  MeshBuilder, ball, blend, bone, carve, clip, drum, ellipsoid, engrave, inflate, mirror, mixIn, noise, placed, slab, smooth, tint,
  type Field, type Paint, type Painter, type TubePoint, type V3,
} from './char-mesh';

export interface RangerModel {
  root: THREE.Group;
  torso: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  gunArm: THREE.Group;
  muzzle: THREE.Mesh;
  shield: THREE.Mesh;
  /** joints below the hips, driven by poseRanger() */
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  footL: THREE.Group;
  footR: THREE.Group;
}

const WHITE = 0xb3b4b2, ORANGE = 0xb5470f, DARK = 0x23262c, STEEL = 0x80858c, GUN = 0x2b2e33, RUBBER = 0x17181b;

/** Paint one piece of the suit. `cloth` 1 gives a matt, puckered weave without wear. */
export const coat = (hex: number, rough: number, metal: number, cloth = 0, extra?: Painter): Painter => (p) => {
  tint(p, hex);
  p.rough = rough;
  p.extra = metal;
  p.rig[0] = cloth ? 0 : Math.max(0, p.edge);
  p.rig[1] = cloth;
  extra?.(p);
};
/** The rock's dust clings to everything below the knee; `ankle` is the height where it is thickest. */
const dusty = (ankle: number, inner: Painter): Painter => (p) => {
  inner(p);
  const d = smooth(ankle + 0.3, ankle, p.y) * (0.35 + 0.65 * noise(p.x * 24, p.y * 24, p.z * 24));
  mixIn(p, 0x4a3f39, d * 1.15);
  p.rough += (0.9 - p.rough) * d;
  p.extra *= 1 - d;
};
/** A small lamp; `gain` above 1 blooms. */
export const lamp = (hex: number, gain: number): Painter => (p) => {
  tint(p, hex, 1);
  p.glow = gain;
  p.rough = 0.3;
  p.ao = 1;
};

/** Builder for suits and machines. The cell sizes in this file are written for close-ups; the game never gets that near. */
export const hardware = (): MeshBuilder => {
  const m = new MeshBuilder();
  m.coarse = 1.32;
  return m;
};

const white = coat(WHITE, 0.42, 0.05);
const orange = coat(ORANGE, 0.45, 0.05);
const cloth = coat(DARK, 0.85, 0, 1);
const steel = coat(STEEL, 0.38, 0.95);
const gunmetal = coat(GUN, 0.45, 0.8);
const rubber = coat(RUBBER, 0.75, 0, 0.5);

const pt = (x: number, y: number, z: number, r: number): TubePoint => ({ p: [x, y, z], r });

const HIP = 0.86;
const THIGH = 0.4;
const SHIN = 0.36;
const FOOT = HIP - THIGH - SHIN;

/** Puckers where a sleeve bends. */
const creased = (f: Field, amp: number, freq: number): Field => (x, y, z) => f(x, y, z) + amp * Math.sin(y * freq + 2 * Math.sin(x * 21 + y * 9) + 1.6 * Math.cos(z * 24)) * (0.5 + 0.5 * Math.sin(y * 13 + x * 8));

function torsoMesh(): MeshBuilder {
  const m = hardware();
  m.reach = 0.07;
  const suit = creased(blend(0.08, ellipsoid(0, 0.07, 0.0, 0.17, 0.12, 0.13), bone([0, 0.1, 0], [0, 0.34, 0], 0.125, 0.14), bone([0, 0.55, 0], [0, 0.72, 0], 0.09, 0.085)), 0.005, 90);
  m.sculpt(suit, 0.022, cloth, 0.5, [0, 0.35, 0]);

  // Breastplate: a tapered shell split down the middle, open at the neck.
  const taper: Field = (x, y, z) => slab(0, 0, 0, 0.2, 0.17, 0.14, 0.085)(x / (0.82 + 0.5 * (y + 0.17)), y, z / (0.9 + 0.35 * (y + 0.17))) * 0.85;
  let chest: Field = placed(taper, [0, 0.45, -0.005]);
  chest = blend(0.03, chest, mirror(ellipsoid(0.095, 0.5, -0.1, 0.095, 0.085, 0.07)));
  chest = carve(chest, drum(0, 0.66, 0, 1, 0.1, 0.09), 0.02);
  const seams: Field = (x, y, z) => Math.min(z < 0 ? Math.abs(x) - 0.004 : 1, Math.abs(y - 0.375 - Math.abs(x) * 0.22) - 0.004, z > 0 ? Math.abs(Math.abs(x) - 0.15) - 0.004 : 1);
  m.sculpt(engrave(chest, seams), 0.0135, coat(WHITE, 0.42, 0.05, 0, (p) => {
    if (p.y < 0.335) tint(p, DARK);
    // Shoulder flash and serial block.
    if (p.z < -0.05 && p.x > 0.05 && p.x < 0.14 && p.y > 0.42 && p.y < 0.445) tint(p, ORANGE);
  }), 0.45, [0, 0.45, 0]);
  // Lamp and dial on the chest.
  m.sculpt(slab(-0.09, 0.4, -0.155, 0.045, 0.03, 0.02, 0.008), 0.012, gunmetal, 0.12, [-0.09, 0.4, -0.155]);
  m.orb([-0.105, 0.402, -0.176], [0.012, 0.012, 0.006], 8, lamp(0x40d0ff, 2));
  m.orb([-0.075, 0.402, -0.176], [0.012, 0.012, 0.006], 8, lamp(0xff7a20, 2));

  // Lobstered belly plates.
  for (let i = 0; i < 2; i++) {
    m.sculpt(clip(blend(0.02, ellipsoid(0, 0.265 - i * 0.07, 0, 0.158 - i * 0.004, 0.05, 0.148)), (_x, _y, z) => z - 0.02, 0.01), 0.016, white, 0.25, [0, 0.23, 0]);
  }
  // Belt with pouches and buckle.
  m.sculpt(clip(ellipsoid(0, 0.115, 0, 0.195, 0.16, 0.16), (_x, y) => Math.abs(y - 0.115) - 0.03, 0.012), 0.014, coat(0x3a3126, 0.7, 0, 0.3), 0.3, [0, 0.115, 0]);
  for (const [x, z, a] of [[-0.17, -0.05, 1.15], [0.17, -0.05, -1.15], [-0.1, 0.13, 2.6], [0.1, 0.13, -2.6]] as const) {
    m.sculpt(placed(blend(0.008, slab(0, 0, 0, 0.042, 0.045, 0.026, 0.014), slab(0, 0.03, -0.004, 0.046, 0.018, 0.029, 0.01)), [x, 0.095, z], [0, a, 0]), 0.013, coat(0x4a4234, 0.75, 0, 0.4), 0.13, [x, 0.095, z]);
  }
  m.sculpt(slab(0, 0.115, -0.158, 0.035, 0.026, 0.014, 0.008), 0.011, steel, 0.09, [0, 0.115, -0.158]);
  // Hip guards.
  m.sculpt(mirror(placed(clip(ellipsoid(0, 0, 0, 0.055, 0.11, 0.1), (x) => -x - 0.01, 0.012), [0.165, 0.04, 0], [0, 0, 0.18])), 0.0145, coat(WHITE, 0.45, 0.05, 0, (p) => {
    if (p.y < -0.02) tint(p, ORANGE);
  }), 0.32, [0, 0.04, 0]);

  // Pauldrons: two overlapping shells a side.
  const cap = (r: number, drop: number): Field => clip(ellipsoid(0, 0, 0, r, r * 0.95, r * 1.12), (x, y) => -y - drop - x * 0.45, 0.014);
  m.sculpt(mirror(placed(cap(0.128, 0.0), [0.265, 0.545, 0], [0, 0, -0.22])), 0.0145, coat(ORANGE, 0.42, 0.05, 0, (p) => {
    if (Math.abs(p.z) < 0.02) tint(p, WHITE);
  }), 0.45, [0, 0.55, 0]);
  m.sculpt(mirror(placed(cap(0.115, 0.07), [0.285, 0.5, 0], [0, 0, -0.3])), 0.016, white, 0.45, [0, 0.5, 0]);

  // Neck ring.
  m.sculpt(carve(blend(0.01, drum(0, 0.655, 0, 1, 0.135, 0.022, 0.01), drum(0, 0.685, 0, 1, 0.12, 0.016, 0.007)), drum(0, 0.66, 0, 1, 0.09, 0.1)), 0.013, steel, 0.2, [0, 0.665, 0]);

  backpack(m);
  helmet(m);
  return m;
}

/** Life support: what the player looks at for the whole game, so it gets the most detail. */
function backpack(m: MeshBuilder): void {
  const shell = blend(0.02, slab(0, 0.43, 0.215, 0.165, 0.2, 0.075, 0.035), slab(0, 0.5, 0.265, 0.1, 0.1, 0.05, 0.025));
  const seams: Field = (x, y) => Math.min(Math.abs(Math.abs(x) - 0.118), Math.abs(y - 0.345)) - 0.0035;
  m.sculpt(carve(engrave(shell, seams), slab(0, 0.3, 0.3, 0.075, 0.028, 0.03, 0.006), 0.006), 0.0135, coat(WHITE, 0.44, 0.05, 0, (p) => {
    if (p.y < 0.335 && Math.abs(p.x) < 0.118) tint(p, 0x3c4046);
    // Hazard stripe across the lid.
    if (p.y > 0.565 && p.y < 0.6 && p.ny < 0.8) tint(p, ORANGE);
  }), 0.3, [0, 0.43, 0.22]);
  // Radiator louvres in the recess.
  for (let i = 0; i < 4; i++) m.sculpt(slab(0, 0.279 + i * 0.0145, 0.281, 0.068, 0.0046, 0.012, 0.002), 0.0085, steel, 0.09, [0, 0.3, 0.28]);
  // Oxygen bottles.
  for (const s of [-1, 1]) {
    const x = s * 0.155;
    m.sculpt(bone([x, 0.3, 0.255], [x, 0.545, 0.255], 0.052, 0.052), 0.0145, coat(STEEL, 0.32, 0.9, 0, (p) => {
      if (p.y > 0.47 && p.y < 0.5) tint(p, ORANGE);
      p.rig[0] = 0.2;
    }), 0.2, [x, 0.42, 0.255]);
    for (const y of [0.335, 0.44]) m.sculpt(carve(drum(x, y, 0.255, 1, 0.06, 0.012, 0.004), drum(x, y, 0.255, 1, 0.046, 0.05)), 0.0125, gunmetal, 0.1, [x, y, 0.255]);
    m.tube([pt(x, 0.58, 0.255, 0.02), pt(x, 0.625, 0.255, 0.018), pt(x, 0.64, 0.255, 0.012)], 9, 1, steel, { straight: true });
    // Hose to the neck ring.
    m.tube([pt(x, 0.61, 0.255, 0.014), pt(x * 0.95, 0.675, 0.23, 0.015), pt(x * 0.8, 0.69, 0.14, 0.015), pt(s * 0.09, 0.66, 0.08, 0.014)], 8, 6, coat(RUBBER, 0.7, 0, 0.5, (p) => {
      p.ao *= 0.7 + 0.3 * Math.sin(p.t * 90);
    }));
    // Thruster bells for the dash.
    m.tube([pt(s * 0.075, 0.25, 0.22, 0.026), pt(s * 0.075, 0.21, 0.225, 0.028), pt(s * 0.075, 0.165, 0.235, 0.046)], 14, 2, gunmetal, { straight: true });
    m.orb([s * 0.075, 0.172, 0.234], [0.036, 0.006, 0.036], 10, lamp(0xff5a10, 1.2));
  }
  // Status bar and beacons.
  m.sculpt(slab(0, 0.525, 0.316, 0.055, 0.022, 0.01, 0.006), 0.0105, gunmetal, 0.1, [0, 0.525, 0.316]);
  for (let i = 0; i < 4; i++) m.orb([-0.036 + i * 0.024, 0.525, 0.327], [0.0085, 0.011, 0.005], 7, lamp(i === 3 ? 0xff7a20 : 0x30d8ff, 2.4));
  m.tube([pt(0.075, 0.6, 0.24, 0.011), pt(0.075, 0.66, 0.24, 0.009), pt(0.077, 0.67, 0.241, 0.0045), pt(0.082, 0.86, 0.255, 0.0035)], 7, 2, gunmetal, { straight: true });
  m.orb([0.082, 0.866, 0.255], [0.01, 0.01, 0.01], 8, lamp(0xff3010, 2.2));
  m.tube([pt(-0.05, 0.62, 0.2, 0.009), pt(-0.04, 0.655, 0.2, 0.009), pt(0.03, 0.655, 0.2, 0.009), pt(0.04, 0.62, 0.2, 0.009)], 7, 3, gunmetal);
}

const visorCut = placed(slab(0, 0, 0, 0.122, 0.074, 0.2, 0.055), [0, 0.858, -0.16], [0.06, 0, 0]);
const skull = blend(0.05, ellipsoid(0, 0.862, 0.012, 0.147, 0.158, 0.172), ellipsoid(0, 0.785, -0.06, 0.105, 0.08, 0.112), ellipsoid(0, 0.85, 0.09, 0.115, 0.12, 0.11));

function helmet(m: MeshBuilder): void {
  const rim = clip(inflate(skull, 0.012), (x, y, z) => Math.abs(visorCut(x, y, z)) - 0.011, 0.005);
  const crest = clip(inflate(skull, 0.014), (x, y, z) => Math.max(Math.abs(x) - 0.028, 0.88 - y, 0.018 - visorCut(x, y, z)), 0.006);
  const seams: Field = (_x, y, z) => Math.min(z > 0.0 ? Math.abs(y - 0.84) : 1, Math.abs(z - 0.045)) - 0.0035;
  m.sculpt(carve(engrave(skull, seams), visorCut, 0.004), 0.0135, white, 0.26, [0, 0.86, 0]);
  m.sculpt(rim, 0.011, gunmetal, 0.24, [0, 0.86, -0.02]);
  m.sculpt(crest, 0.0125, orange, 0.24, [0, 0.92, 0]);
  // Ear pods with lights.
  for (const s of [-1, 1]) {
    m.sculpt(blend(0.008, drum(s * 0.147, 0.86, 0.02, 0, 0.052, 0.02, 0.009), drum(s * 0.165, 0.86, 0.02, 0, 0.032, 0.016, 0.006)), 0.0125, gunmetal, 0.1, [s * 0.15, 0.86, 0.02]);
    m.tube([pt(s * 0.172, 0.888, -0.06, 0.016), pt(s * 0.169, 0.888, -0.12, 0.018)], 10, 1, gunmetal, { straight: true, capStart: true });
    m.orb([s * 0.169, 0.888, -0.121], [0.014, 0.014, 0.005], 8, lamp(0xd8f0ff, 2.2));
  }
  m.orb([0, 0.9, 0.193], [0.02, 0.006, 0.008], 8, lamp(0x30d8ff, 2));
}

const limb = (a: V3, b: V3, ra: number, rb: number) => creased(bone(a, b, ra, rb), 0.004, 110);

/** Rounded plate lying along the front (or outside) of a limb from `a` to `b`. */
const guard = (a: V3, b: V3, ra: number, rb: number, side: V3, gap = 0): Field =>
  clip(bone(a, b, ra, rb), (x, y, z) => gap - ((x - a[0]) * side[0] + (y - a[1]) * side[1] + (z - a[2]) * side[2]), 0.012);

function thighMesh(s: number): MeshBuilder {
  const m = hardware();
  m.reach = 0.06;
  m.sculpt(limb([0, 0.03, 0], [0, -THIGH, 0], 0.088, 0.066), 0.02, cloth, 0.35, [0, -0.18, 0]);
  m.sculpt(guard([s * 0.008, -0.09, -0.012], [s * 0.004, -0.29, -0.012], 0.088, 0.074, [s * 0.5, 0, -0.85], -0.012), 0.0145, coat(WHITE, 0.44, 0.05, 0, (p) => {
    if (p.y < -0.27 && p.y > -0.295) tint(p, ORANGE);
  }), 0.25, [0, -0.19, 0]);
  m.sculpt(guard([s * 0.012, -0.12, 0.012], [s * 0.004, -0.3, 0.012], 0.084, 0.07, [s * 0.35, 0, 0.9], 0.012), 0.0155, coat(0x8b8d8f, 0.5, 0.05), 0.25, [0, -0.2, 0]);
  // Holster on the right, tool roll on the left.
  m.sculpt(placed(blend(0.01, slab(0, 0, 0, 0.022, 0.07, 0.04, 0.012), slab(0.004, 0.05, 0, 0.026, 0.024, 0.045, 0.01)), [s * 0.096, -0.17, 0.02], [0, 0, s * 0.06]), 0.014, coat(s > 0 ? 0x2a2622 : 0x4a4234, 0.7, 0, 0.4), 0.13, [s * 0.096, -0.17, 0.02]);
  return m;
}

function shinMesh(): MeshBuilder {
  const m = hardware();
  m.reach = 0.06;
  m.sculpt(limb([0, 0.0, 0], [0, -SHIN, 0.01], 0.066, 0.052), 0.02, dusty(-SHIN, cloth), 0.32, [0, -0.17, 0]);
  m.sculpt(blend(0.01, clip(ellipsoid(0, 0.0, -0.03, 0.066, 0.07, 0.062), (_x, _y, z) => z + 0.02, 0.012), slab(0, 0, -0.088, 0.028, 0.034, 0.01, 0.008)), 0.0135, orange, 0.13, [0, 0, -0.03]);
  m.sculpt(guard([0, -0.1, -0.012], [0, -0.3, -0.008], 0.078, 0.066, [0, 0, -1], -0.025), 0.0145, dusty(-SHIN, coat(WHITE, 0.44, 0.05)), 0.22, [0, -0.2, 0]);
  m.sculpt(guard([0, -0.12, 0.018], [0, -0.28, 0.018], 0.07, 0.056, [0, 0, 1], 0.005), 0.0155, dusty(-SHIN, coat(0x8b8d8f, 0.5, 0.05)), 0.2, [0, -0.2, 0.02]);
  m.sculpt(carve(drum(0, -0.315, 0.002, 1, 0.076, 0.02, 0.009), drum(0, -0.31, 0, 1, 0.04, 0.1)), 0.014, gunmetal, 0.12, [0, -0.31, 0]);
  return m;
}

function bootMesh(): MeshBuilder {
  const m = hardware();
  m.reach = 0.05;
  const base = -FOOT;
  const boot = blend(0.045, ellipsoid(0, base + 0.075, 0.012, 0.06, 0.075, 0.075), ellipsoid(0, base + 0.05, -0.1, 0.058, 0.05, 0.1));
  m.sculpt(clip(boot, (_x, y) => base + 0.022 - y, 0.006), 0.0145, dusty(-FOOT - 0.02, coat(0x9a9c9c, 0.5, 0.05, 0, (p) => {
    if (p.z < -0.125) tint(p, ORANGE);
  })), 0.22, [0, base + 0.06, -0.05]);
  const sole = clip(inflate(boot, 0.008), (_x, y) => Math.max(base - y, y - base - 0.028), 0.005);
  const lugs: Field = (x, y, z) => Math.max(sole(x, y, z), y < base + 0.012 ? Math.sin(z * 150) * 0.004 - 0.0005 : -1);
  m.sculpt(lugs, 0.0145, rubber, 0.22, [0, base + 0.04, -0.05]);
  return m;
}

/** An arm posed from shoulder to elbow to hand; coordinates are relative to the shoulder. */
function armMesh(elbow: V3, hand: V3, s: number, grip: V3): MeshBuilder {
  const m = hardware();
  m.reach = 0.06;
  const O: V3 = [0, 0, 0];
  const mid = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const c = mid(O, hand, 0.5);
  m.sculpt(creased(blend(0.03, bone(O, elbow, 0.066, 0.052), bone(elbow, hand, 0.052, 0.042)), 0.004, 100), 0.019, cloth, 0.42, c);
  const out: V3 = [s * 0.8, 0.45, 0.1];
  m.sculpt(guard(mid(O, elbow, 0.3), mid(O, elbow, 0.74), 0.066, 0.06, out, -0.02), 0.0145, white, 0.4, c);
  m.sculpt(guard(mid(elbow, hand, 0.22), mid(elbow, hand, 0.8), 0.062, 0.052, out, -0.03), 0.0145, coat(WHITE, 0.44, 0.05, 0, (p) => {
    if (noise(p.z * 9, 2, 3) > 0.78) tint(p, 0x8b8d8f);
  }), 0.45, c);
  m.sculpt(clip(ball(elbow[0], elbow[1], elbow[2], 0.064), (x, y, z) => -((x - elbow[0]) * out[0] + (y - elbow[1]) * out[1] + (z - elbow[2]) * 0.6), 0.01), 0.0145, orange, 0.12, elbow);
  // Cuff and glove: a palm with curled fingers.
  const cuff = mid(elbow, hand, 0.9);
  m.sculpt(bone(cuff, mid(elbow, hand, 0.97), 0.052, 0.05), 0.014, gunmetal, 0.1, cuff);
  const h: V3 = [hand[0] + grip[0] * 0.5, hand[1] + grip[1] * 0.5, hand[2] + grip[2] * 0.5];
  const fingers: Field[] = [];
  for (let i = 0; i < 4; i++) {
    const z = h[2] - 0.034 + i * 0.022;
    fingers.push(bone([h[0] + s * 0.032, h[1] - 0.01, z], [h[0] + s * 0.018, h[1] + 0.036, z], 0.0135, 0.0125));
    fingers.push(bone([h[0] + s * 0.018, h[1] + 0.036, z], [h[0] - s * 0.02, h[1] + 0.034, z], 0.0125, 0.0115));
  }
  m.sculpt(blend(0.008, blend(0.03, ellipsoid(h[0], h[1], h[2], 0.04, 0.036, 0.05), ball(hand[0], hand[1], hand[2], 0.04)), ...fingers), 0.011, rubber, 0.14, h);
  return m;
}

/** Pulse rifle along -Z; the bore is at x = 0, y = 0. */
function rifleMesh(): MeshBuilder {
  const m = hardware();
  m.reach = 0.045;
  const receiver = blend(0.012, slab(0, 0, -0.36, 0.034, 0.05, 0.17, 0.014), slab(0, 0.012, -0.22, 0.026, 0.034, 0.07, 0.012));
  const cuts: Field = (x, y, z) => Math.min(Math.abs(z + 0.33) - 0.0025, Math.abs(y - 0.012) - 0.0025);
  m.sculpt(engrave(receiver, cuts, 0.006, 0.008), 0.0115, gunmetal, 0.24, [0, 0, -0.34]);
  // Stock, grip and magazine.
  m.sculpt(blend(0.015, bone([0, 0.0, -0.2], [0, -0.012, -0.08], 0.02, 0.022), slab(0, -0.03, -0.055, 0.022, 0.062, 0.018, 0.012)), 0.012, rubber, 0.18, [0, -0.02, -0.11]);
  m.sculpt(placed(slab(0, 0, 0, 0.017, 0.058, 0.024, 0.014), [0, -0.09, -0.26], [0.3, 0, 0]), 0.012, rubber, 0.12, [0, -0.09, -0.26]);
  m.sculpt(placed(slab(0, 0, 0, 0.02, 0.07, 0.036, 0.01), [0, -0.1, -0.4], [-0.14, 0, 0]), 0.012, coat(0x4a4d52, 0.45, 0.6), 0.13, [0, -0.1, -0.4]);
  m.orb([0.0205, -0.09, -0.4], [0.003, 0.03, 0.007], 8, lamp(0x30c8ff, 2));
  m.orb([-0.0205, -0.09, -0.4], [0.003, 0.03, 0.007], 8, lamp(0x30c8ff, 2));
  // Fore-end with cooling slots, painted.
  const fore = slab(0, -0.005, -0.62, 0.031, 0.038, 0.11, 0.014);
  m.sculpt((x, y, z) => Math.max(fore(x, y, z), -Math.max(Math.abs(((z + 9) % 0.04) - 0.02) - 0.008, Math.abs(y - 0.008) - 0.014, 0.022 - Math.abs(x))), 0.0105, coat(ORANGE, 0.46, 0.05), 0.15, [0, -0.005, -0.62]);
  // Barrel, shroud and brake.
  m.tube([pt(0, 0.002, -0.7, 0.021), pt(0, 0.002, -0.86, 0.0185), pt(0, 0.002, -0.862, 0.0135), pt(0, 0.002, -0.98, 0.0125), pt(0, 0.002, -0.982, 0.021), pt(0, 0.002, -1.07, 0.0225)], 14, 1, steel, { straight: true });
  m.orb([0, 0.002, -1.0705], [0.012, 0.012, 0.002], 8, lamp(0x2090c0, 0.8));
  // Rail and holographic sight.
  m.sculpt(slab(0, 0.057, -0.44, 0.013, 0.008, 0.2, 0.003), 0.0105, gunmetal, 0.23, [0, 0.057, -0.44]);
  m.sculpt(carve(slab(0, 0.088, -0.36, 0.024, 0.03, 0.036, 0.009), slab(0, 0.093, -0.36, 0.0155, 0.02, 0.08, 0.004), 0.003), 0.0095, gunmetal, 0.09, [0, 0.088, -0.36]);
  // Flashlight slung under the barrel.
  m.tube([pt(0, -0.055, -0.7, 0.018), pt(0, -0.055, -0.82, 0.018), pt(0, -0.055, -0.835, 0.027), pt(0, -0.055, -0.88, 0.029)], 14, 1, gunmetal, { straight: true, capStart: true });
  m.orb([0, -0.055, -0.881], [0.024, 0.024, 0.004], 12, lamp(0xfff4dc, 3.2));
  return m;
}

/** The lone space ranger. Faces -Z, stands on y = 0, about 1.8 m to the top of the helmet. */
export function buildRanger(): RangerModel {
  const suit = suitMaterial();
  const solid = (b: MeshBuilder) => {
    const o = new THREE.Mesh(b.build(), suit);
    o.castShadow = true;
    return o;
  };
  const group = (x: number, y: number, z: number, parent: THREE.Object3D, ...kids: THREE.Object3D[]) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    if (kids.length) g.add(...kids);
    parent.add(g);
    return g;
  };

  const root = new THREE.Group();
  const torso = group(0, 0.78, 0, root, solid(torsoMesh()));

  const visor = new THREE.Mesh(
    hardware().sculpt(clip(inflate(skull, 0.004), inflate(visorCut, 0.001), 0.004), 0.0125, coat(0xffffff, 1, 1), 0.24, [0, 0.86, -0.05]).build(),
    new THREE.MeshPhysicalMaterial({
      color: 0x1c3a46, metalness: 0.9, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03,
      emissive: new THREE.Color(0.006, 0.055, 0.08),
    }),
  );
  torso.add(visor);

  const makeLeg = (s: number) => {
    const hip = group(s * 0.1, HIP, 0, root, solid(thighMesh(s)));
    hip.rotation.order = 'YXZ';
    const knee = group(0, -THIGH, 0, hip, solid(shinMesh()));
    const foot = group(0, -SHIN, 0, knee, solid(bootMesh()));
    return { hip, knee, foot };
  };
  const L = makeLeg(-1);
  const Rt = makeLeg(1);

  // Both arms are modelled reaching for the rifle.
  const armL = group(-0.255, 0.53, -0.01, torso, solid(armMesh([-0.045, -0.235, -0.16], [0.33, -0.165, -0.51], -1, [0.05, 0.02, -0.03])));
  const gunArm = group(0.25, 0.5, 0, torso, solid(armMesh([0.13, -0.22, -0.02], [-0.045, -0.2, -0.27], 1, [-0.035, 0.03, -0.02])));
  const rifle = solid(rifleMesh());
  rifle.position.set(-0.09, -0.1, -0.06);
  gunArm.add(rifle);

  const muzzle = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.2, 3),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  muzzle.position.set(-0.09, -0.1, -1.24);
  gunArm.add(muzzle);

  // Energy bubble: invisible face on, bright at the rim.
  const shieldMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal; vV = -mv.xyz; vP = position;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.5);
        vec3 p = normalize(vP) * 7.0;
        vec3 c = abs(fract(p + 0.5 * sin(p.yzx)) - 0.5);
        float cell = 1.0 - smoothstep(0.0, 0.09, min(c.x, min(c.y, c.z)));
        gl_FragColor = vec4(vec3(0.16, 0.5, 1.3) * (f * 1.1 + cell * 0.12 + 0.02), 1.0);
      }`,
  });
  const shield = new THREE.Mesh(new THREE.SphereGeometry(1.15, 40, 28), shieldMat);
  shield.position.y = 0.9;
  shield.visible = false;
  root.add(shield);

  const model: RangerModel = { root, torso, legL: L.hip, legR: Rt.hip, armL, gunArm, muzzle, shield, kneeL: L.knee, kneeR: Rt.knee, footL: L.foot, footR: Rt.foot };
  poseRanger(model, 0, 0, 0);
  return model;
}

/**
 * Pose the legs for `stride` radians of the walk cycle at intensity `amp`
 * (0 standing, 1 running) and set the body on whichever foot is planted.
 * `strafe` (-1..1) turns the hips toward the direction of travel.
 */
export function poseRanger(m: RangerModel, stride: number, amp: number, strafe: number): void {
  let reach = 0;
  const leg = (hip: THREE.Group, knee: THREE.Group, foot: THREE.Group, phase: number, side: number) => {
    const s = Math.sin(phase);
    // The knee folds while the leg travels forward and gives slightly under load.
    const fold = Math.max(0, Math.cos(phase + 0.35));
    const h = 0.1 + side * 0.07 * (1 - amp) + amp * (0.1 + 0.62 * s);
    const k = 0.16 + amp * (0.12 + 1.15 * fold * fold);
    hip.rotation.set(h, -strafe * 0.55, side * 0.05 * (1 - amp * 0.6));
    knee.rotation.x = -k;
    // Keep a planted sole flat; let the toe trail behind in the air.
    foot.rotation.x = (k - h) * (1 - 0.55 * amp * fold) - amp * 0.35 * Math.max(0, -s) * fold;
    reach = Math.max(reach, THIGH * Math.cos(h) + SHIN * Math.cos(h - k) + FOOT);
  };
  leg(m.legL, m.kneeL, m.footL, stride, -1);
  leg(m.legR, m.kneeR, m.footR, stride + Math.PI, 1);
  m.legL.position.y = m.legR.position.y = reach;
  m.torso.position.y = reach - (HIP - 0.78);
  // The off hand rides the recoil with the rifle.
  m.armL.position.z = -0.01 + m.gunArm.position.z;
}
