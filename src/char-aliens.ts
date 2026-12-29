import * as THREE from 'three';
import type { AlienKind } from './config';
import type { AlienLook } from './char-materials';
import {
  MeshBuilder, ball, blend, bone, carve, clip, ellipsoid, inflate, mirror, mixIn, noise, placed, smooth, tint,
  type Field, type Paint, type Painter, type TubePoint, type V3,
} from './char-mesh';

export type Detail = 'high' | 'low';

export interface AlienGeo {
  body: THREE.BufferGeometry;
  legsA: THREE.BufferGeometry;
  legsB: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  /** all of the above in one mesh; this is what the swarm draws */
  merged: THREE.BufferGeometry;
  height: number;
}

/** Heights used for hits, placement and effects. Rules, not looks: they do not follow the sculpts. */
export const ALIEN_HEIGHT: Record<AlienKind, number> = { crawler: 0.8, skitter: 0.8, spitter: 1.25, bloater: 1.5, brute: 1.25, boss: 1.6 };

export const ALIEN_LOOK: Record<AlienKind, AlienLook> = {
  crawler: { tile: 2.6, bump: 0.6, lip: 0.05, gait: { stride: 0.2, lift: 0.13, bob: 0.025, sway: 0.05 } },
  skitter: { tile: 3.2, bump: 0.5, lip: 0.04, gait: { stride: 0.3, lift: 0.2, bob: 0.05, sway: 0.07 } },
  spitter: { tile: 2.0, bump: 0.65, lip: 0.05, gait: { stride: 0.2, lift: 0.12, bob: 0.03, sway: 0.05 } },
  bloater: { tile: 1.7, bump: 0.65, lip: 0.05, gait: { stride: 0.13, lift: 0.1, bob: 0.03, sway: 0.08 } },
  brute: { tile: 2.1, bump: 0.7, lip: 0.05, gait: { stride: 0.22, lift: 0.13, bob: 0.035, sway: 0.04 } },
  boss: { tile: 3.0, bump: 0.7, lip: 0.045, gait: { stride: 0.2, lift: 0.14, bob: 0.025, sway: 0.03 } },
};

const LEG = 1, JAW = 2, FEELER = 3;

interface Parts {
  body: MeshBuilder;
  legsA: MeshBuilder;
  legsB: MeshBuilder;
  glow: MeshBuilder;
}

/** Uneven pigment: two octaves of soft blotches, about -1..1. */
const blotch = (p: Paint, f: number) => (noise(p.x * f + 7, p.y * f + 3, p.z * f + 11) + 0.5 * noise(p.x * f * 2.7, p.y * f * 2.7 + 5, p.z * f * 2.7) - 0.75) * 1.5;
/** Undersides see less sky. */
const under = (p: Paint) => {
  p.ao *= 0.62 + 0.38 * smooth(-0.9, 0.3, p.ny);
};

const eyePaint = (hex: number): Painter => (p) => {
  tint(p, hex);
  p.glow = 1;
  p.rough = 0.15;
  p.ao = 1;
};

/** Horn, claw or tooth: dark root, pale polished tip, growth rings. */
const hornPaint = (root: number, tip: number, code = 0, reach = 1): Painter => (p) => {
  tint(p, root);
  mixIn(p, tip, smooth(0.1, 0.75, p.t));
  p.rough = 0.5 - 0.22 * p.t;
  p.extra = 0.5 * (1 - p.t);
  p.rig[0] = code ? p.t * reach : 0; // code 0 would make it breathe
  p.rig[2] = code;
  p.rig[3] = p.t * 7;
};

interface LegSpec {
  /** hip, any joints, foot; each with its radius */
  pts: TubePoint[];
  /** gait phase */
  phase: number;
  skin: number;
  dark: number;
  tip: number;
  /** spurs along the shin, as fractions of its length */
  spurs?: number[];
  spur?: number;
  seg?: number;
  toes?: number;
  /** 0..1: how sharply segments pinch in at the joints */
  pinch?: number;
}

const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A jointed right-hand leg: swollen at the joints, tapering to a claw. */
function legMesh(spec: LegSpec, detail: Detail, occluder: Field): MeshBuilder {
  const m = new MeshBuilder();
  m.occluder = occluder;
  const n = spec.pts.length;
  const seg = Math.max(5, Math.round((spec.seg ?? 8) * (detail === 'low' ? 0.65 : 1)));
  // Pinch the tube on either side of each joint so segments read as separate pieces of armour.
  const k = 0.2 * (spec.pinch ?? 1);
  const pts: TubePoint[] = [spec.pts[0]];
  for (let i = 1; i < n; i++) {
    const a = spec.pts[i - 1], b = spec.pts[i];
    pts.push({ p: lerp3(a.p, b.p, 0.42), r: (a.r * 0.5 + b.r * 0.5) * 1.12 });
    if (i < n - 1) {
      pts.push({ p: lerp3(a.p, b.p, 0.86), r: b.r * (1 - k) });
      pts.push({ p: b.p, r: b.r * (1 + k * 0.9) });
      pts.push({ p: lerp3(b.p, spec.pts[i + 1].p, 0.12), r: b.r * (1 - k) });
    } else pts.push(b);
  }
  const rig = (p: Paint, w: number) => {
    p.rig[0] = w;
    p.rig[1] = spec.phase;
    p.rig[2] = LEG;
  };
  m.tube(pts, seg, detail === 'low' ? 1 : 2, (p) => {
    tint(p, spec.skin);
    mixIn(p, spec.dark, 0.35 + 0.5 * smooth(0.25, 0.9, p.t) + blotch(p, 9) * 0.3);
    mixIn(p, spec.tip, smooth(0.86, 1, p.t));
    p.rough = 0.42 - 0.12 * p.t;
    under(p);
    rig(p, p.t);
  });
  // Bristles, spurs and toes are too fine to matter on the simple version.
  const knee = spec.pts[n - 2], foot = spec.pts[n - 1];
  if (spec.spurs && detail === 'high') {
    const share = 0.55;
    for (const s of spec.spurs) {
      const at = lerp3(knee.p, foot.p, s);
      const r = knee.r + (foot.r - knee.r) * s;
      const l = spec.spur ?? 0.09;
      const w = share + (1 - share) * s;
      m.tube([{ p: at, r: r * 0.8 }, { p: [at[0] + l * 0.75, at[1] + l * 0.35, at[2] - l * 0.1], r: r * 0.35 }, { p: [at[0] + l * 1.2, at[1] + l * 0.95, at[2] - l * 0.15], r: 0.002 }], 5, 1, (p) => {
        tint(p, spec.dark);
        mixIn(p, spec.tip, p.t * 0.7);
        p.rough = 0.35;
        rig(p, w);
      });
    }
  }
  if (spec.toes) {
    const f = foot.p, r = foot.r;
    for (let i = 0; i < spec.toes; i++) {
      const a = (i / Math.max(1, spec.toes - 1) - 0.5) * 1.9 + Math.atan2(f[0] * 0.6, 1);
      const sx = Math.sin(a), cz = Math.cos(a);
      m.tube(
        [{ p: [f[0] + sx * r * 0.2, f[1] + r * 0.55, f[2] + cz * r * 0.2], r: r * 0.5 }, { p: [f[0] + sx * r * 1.15, f[1] + r * 0.45, f[2] + cz * r * 1.15], r: r * 0.36 }, { p: [f[0] + sx * r * 1.85, 0.012, f[2] + cz * r * 1.85], r: 0.006 }],
        detail === 'low' ? 4 : 6, detail === 'low' ? 1 : 2,
        (p) => {
          tint(p, spec.dark);
          mixIn(p, spec.tip, smooth(0.35, 0.8, p.t));
          p.rough = 0.4;
          rig(p, 1);
        },
      );
    }
  }
  return m;
}

/** Build each leg on the right and its mirror image half a cycle out of step on the left. */
function addLegs(out: Parts, specs: LegSpec[], detail: Detail, occluder: Field): void {
  specs.forEach((spec, i) => {
    const m = legMesh(spec, detail, occluder);
    const right = i % 2 ? out.legsB : out.legsA, left = i % 2 ? out.legsA : out.legsB;
    right.add(m);
    left.add(m, true, (r) => (r[1] += Math.PI));
  });
}

/** Add a tube and its mirror image. */
function pair(to: MeshBuilder, pts: TubePoint[], seg: number, sub: number, paint: Painter): void {
  const m = new MeshBuilder();
  m.occluder = to.occluder;
  m.tube(pts, seg, sub, paint);
  to.add(m).add(m, true);
}
const pt = (x: number, y: number, z: number, r: number): TubePoint => ({ p: [x, y, z], r });

type Builder = (o: Parts, d: Detail) => void;

// ---------------------------------------------------------------- the six kinds

/** Beetle: domed, ridged wing cases, a broad collar and scything jaws. */
const crawler: Builder = (o, d) => {
  const lo = d === 'low';
  const dome = clip(ellipsoid(0, 0.4, -0.16, 0.36, 0.34, 0.56), (_x, y) => 0.3 - y, 0.06);
  const skirt = ellipsoid(0, 0.36, -0.14, 0.42, 0.07, 0.6);
  const ridges: Field = (x, y, z) => blend(0.05, dome, skirt)(x, y, z) + 0.012 * Math.cos(Math.min(6, Math.abs(x) * 30)) * smooth(0.35, 0.55, y);
  const belly = ellipsoid(0, 0.31, -0.12, 0.27, 0.13, 0.5);
  const collar = blend(0.04, ellipsoid(0, 0.42, 0.36, 0.31, 0.2, 0.19), ellipsoid(0, 0.36, 0.38, 0.35, 0.06, 0.2));
  const head = blend(0.05, ellipsoid(0, 0.38, 0.62, 0.18, 0.13, 0.18), mirror(ball(0.12, 0.44, 0.68, 0.075)), mirror(ellipsoid(0.08, 0.33, 0.76, 0.08, 0.06, 0.08)));
  const f = blend(0.02, blend(0.05, ridges, belly), collar, head);
  o.body.sculpt(f, lo ? 0.09 : 0.056, (p) => {
    const top = smooth(0.32, 0.46, p.y);
    tint(p, 0x3a3418);
    mixIn(p, 0x5c6a2c, top);
    mixIn(p, 0x7a6e34, top * smooth(0.05, 0.6, blotch(p, 6)) * 0.8);
    mixIn(p, 0x1e2610, top * smooth(0.0, 0.7, -blotch(p, 4)) * 0.8);
    if (p.z > 0.2) mixIn(p, 0x232a12, 0.45);
    if (p.z > 0.5) mixIn(p, 0x1a1c0e, 0.55);
    mixIn(p, 0x8a7c40, smooth(0.33, 0.4, Math.abs(p.x)) * 0.7);
    p.rough = 0.62 - 0.32 * top;
    const seam = p.z < 0.22 ? smooth(0.03, 0.005, Math.abs(p.x)) * top : 0;
    p.ao *= 1 - 0.6 * seam;
    under(p);
    p.extra = p.z < 0.22 ? top : 0;
    p.rig[0] = p.z < 0.1 ? 0.35 * (1 - top) : 0;
    p.rig[3] = (p.z + 1 + p.x * p.x * 0.8) * 5.5;
  }, 1);
  o.body.occluder = f;
  o.body.reach = 0.1;
  pair(o.body, [pt(0.08, 0.33, 0.74, 0.05), pt(0.19, 0.31, 0.86, 0.045), pt(0.19, 0.29, 1.0, 0.03), pt(0.06, 0.28, 1.1, 0.004)], lo ? 5 : 8, lo ? 1 : 3, hornPaint(0x2a2412, 0xc9b784, JAW));
  if (!lo) pair(o.body, [pt(0.05, 0.27, 0.74, 0.025), pt(0.08, 0.22, 0.82, 0.02), pt(0.03, 0.2, 0.88, 0.004)], 6, 2, hornPaint(0x2a2412, 0x8a7c50, JAW, 0.5));
  pair(o.body, [pt(0.08, 0.47, 0.74, 0.016), pt(0.2, 0.62, 0.92, 0.011), pt(0.34, 0.6, 1.12, 0.003)], lo ? 3 : 5, lo ? 1 : 3, hornPaint(0x1a1c0e, 0x4a4420, FEELER));
  for (let i = 0; i < 3; i++) {
    const z = 0.36 - i * 0.24, y = i ? 0.71 - i * 0.02 : 0.6;
    o.body.tube([pt(0, y - 0.03, z, 0.05), pt(0, y + 0.07, z - 0.05, 0.028), pt(0, y + 0.14, z - 0.14, 0.003)], lo ? 5 : 7, lo ? 1 : 2, hornPaint(0x3a4018, 0x9a8a50));
  }
  for (const s of [-1, 1]) {
    o.glow.orb([s * 0.135, 0.46, 0.735], [0.055, 0.058, 0.05], lo ? 6 : 10, eyePaint(0xc8ff28));
    if (!lo) o.glow.orb([s * 0.07, 0.485, 0.755], [0.024, 0.024, 0.022], 7, eyePaint(0xc8ff28));
  }
  const leg = (phase: number, hz: number, kz: number, fz: number, reach: number): LegSpec => ({
    pts: [pt(0.18, 0.3, hz, 0.055), pt(0.47 * reach, 0.52, kz, 0.045), pt(0.64 * reach, 0.24, (kz + fz * 2) / 3, 0.03), pt(0.8 * reach, 0.012, fz, 0.01)],
    phase, skin: 0x46431c, dark: 0x1c1c0c, tip: 0x0c0b06, spurs: [0.2], spur: 0.07, seg: 6,
  });
  addLegs(o, [leg(0, 0.36, 0.5, 0.68, 0.94), leg(Math.PI, 0.08, 0.06, 0.04, 1.05), leg(0.25, -0.22, -0.42, -0.66, 1)], d, f);
};

/** Slim runner: arched, waisted body on four stilts, needle beak, whip tail with a lit barb. */
const skitter: Builder = (o, d) => {
  const lo = d === 'low';
  const f = blend(
    0.07,
    ellipsoid(0, 0.55, 0.16, 0.15, 0.14, 0.26),
    ellipsoid(0, 0.54, -0.26, 0.165, 0.16, 0.3),
    bone([0, 0.56, 0.3], [0, 0.6, 0.48], 0.075, 0.07),
    ellipsoid(0, 0.6, 0.56, 0.1, 0.09, 0.17),
    bone([0, 0.57, 0.62], [0, 0.49, 0.95], 0.06, 0.012),
    mirror(ball(0.075, 0.645, 0.56, 0.05)),
    mirror(bone([0.08, 0.6, 0.2], [0.2, 0.58, 0.26], 0.07, 0.055)),
    mirror(bone([0.08, 0.6, -0.2], [0.2, 0.58, -0.28], 0.07, 0.055)),
  );
  o.body.sculpt(f, lo ? 0.062 : 0.041, (p) => {
    const top = smooth(0.48, 0.64, p.y + p.ny * 0.05);
    tint(p, 0x4a2c54);
    mixIn(p, 0x855098, top);
    // Tiger bands across the back.
    mixIn(p, 0x1c0a26, top * smooth(0.15, 0.6, Math.sin(p.z * 30 + blotch(p, 7) * 2) * 0.7 + 0.1) * 0.85);
    mixIn(p, 0xb070a0, smooth(0.5, 0.42, p.y) * 0.4);
    if (p.z > 0.7) mixIn(p, 0x140a18, smooth(0.7, 0.85, p.z));
    p.rough = 0.42 - 0.17 * top;
    under(p);
    p.extra = p.z < 0.36 ? top : 0;
    p.rig[0] = p.z < 0 ? 0.3 : 0;
    p.rig[3] = (p.z + 1) * 9;
  }, 1.1);
  o.body.occluder = f;
  o.body.reach = 0.08;
  const tail: Painter = (p) => {
    tint(p, 0x4e3060);
    mixIn(p, 0x140a1a, smooth(0.4, 0.9, p.t) * 0.8);
    p.rough = 0.35;
    p.extra = 1;
    p.rig[0] = p.t;
    p.rig[2] = FEELER;
    p.rig[3] = p.t * 11;
  };
  o.body.tube([pt(0, 0.54, -0.42, 0.11), pt(0, 0.55, -0.66, 0.066), pt(0, 0.68, -0.86, 0.042), pt(0, 0.88, -0.93, 0.03), pt(0, 1.0, -0.88, 0.034)], lo ? 6 : 9, lo ? 2 : 4, tail);
  o.glow.orb([0, 1.02, -0.865], [0.05, 0.062, 0.05], lo ? 6 : 9, (p) => {
    eyePaint(0xff40e0)(p);
    p.rig[0] = 1;
    p.rig[2] = FEELER;
  });
  o.body.tube([pt(0, 1.04, -0.86, 0.036), pt(0, 1.13, -0.79, 0.016), pt(0, 1.14, -0.67, 0.002)], lo ? 4 : 6, lo ? 1 : 2, (p) => {
    hornPaint(0x24102c, 0xd8b8d8)(p);
    p.rig[0] = 1;
    p.rig[2] = FEELER;
  });
  // Swept-back crest.
  pair(o.body, [pt(0.05, 0.66, 0.5, 0.035), pt(0.1, 0.74, 0.36, 0.022), pt(0.13, 0.78, 0.2, 0.002)], lo ? 4 : 6, lo ? 1 : 2, hornPaint(0x2a1034, 0xb890c0));
  pair(o.body, [pt(0.045, 0.555, 0.64, 0.022), pt(0.085, 0.5, 0.76, 0.018), pt(0.03, 0.44, 0.88, 0.002)], lo ? 4 : 6, lo ? 1 : 2, hornPaint(0x24102c, 0xc8a8c8, JAW, 0.7));
  for (const s of [-1, 1]) o.glow.orb([s * 0.092, 0.655, 0.595], [0.038, 0.044, 0.05], lo ? 6 : 9, eyePaint(0xff40e0));
  const leg = (phase: number, z: number, dir: number): LegSpec => ({
    pts: [pt(0.17, 0.58, z, 0.046), pt(0.42, 0.86, z + dir * 0.14, 0.03), pt(0.62, 0.4, z + dir * 0.28, 0.021), pt(0.8, 0.01, z + dir * 0.34, 0.007)],
    phase, skin: 0x4c305a, dark: 0x1a0c22, tip: 0x0a060c, spurs: [0.2], spur: 0.07, seg: 6,
  });
  addLegs(o, [leg(0, 0.24, 1), leg(Math.PI, -0.26, -1)], d, f);
};

/** Toad-like: squat, broad, a siphon for a mouth and a lit acid sac gripped by ribs on its back. */
const spitter: Builder = (o, d) => {
  const lo = d === 'low';
  const sac: V3 = [0, 0.96, -0.3];
  const hull = blend(
    0.12,
    ellipsoid(0, 0.62, -0.2, 0.43, 0.33, 0.52),
    ellipsoid(0, 0.6, 0.22, 0.29, 0.24, 0.28),
    ellipsoid(0, 0.6, 0.46, 0.2, 0.17, 0.2),
    mirror(ball(0.13, 0.73, 0.5, 0.07)),
    mirror(ball(0.31, 0.5, 0.22, 0.14)),
    mirror(ball(0.32, 0.5, -0.42, 0.15)),
  );
  const cup = clip(inflate(ellipsoid(sac[0], sac[1], sac[2], 0.33, 0.27, 0.33), 0.045), (_x, y, z) => y - 0.93 + (z + 0.3) * 0.12, 0.05);
  const siphon = carve(blend(0.03, bone([0, 0.56, 0.5], [0, 0.6, 0.84], 0.125, 0.09), ellipsoid(0, 0.605, 0.86, 0.125, 0.125, 0.06)), bone([0, 0.6, 0.88], [0, 0.61, 1.0], 0.05, 0.085), 0.02);
  const f = blend(0.06, hull, cup, siphon);
  o.body.sculpt(f, lo ? 0.088 : 0.056, (p) => {
    const top = smooth(0.45, 0.75, p.y + p.ny * 0.1);
    const b = blotch(p, 5);
    tint(p, 0x3c5a4c);
    mixIn(p, 0x2a5852, top);
    mixIn(p, 0x0c2a2a, smooth(0.1, 0.5, b) * 0.85);
    mixIn(p, 0x5f9078, smooth(0.2, 0.6, -b) * 0.55 * top);
    // Skin stretched over the sac glows through at the rim.
    const dx = p.x / 0.36, dy = (p.y - sac[1]) / 0.31, dz = (p.z - sac[2]) / 0.36;
    mixIn(p, 0x2fae84, smooth(1.25, 0.95, Math.hypot(dx, dy, dz)) * 0.6);
    if (p.z > 0.6) mixIn(p, 0x5a3a48, smooth(0.6, 0.9, p.z) * 0.8);
    p.rough = 0.38 + 0.2 * (1 - top);
    under(p);
    p.extra = p.z > 0.5 ? 0.8 : 0;
    p.rig[0] = 0.3 * smooth(0.5, 0.2, p.z);
    p.rig[3] = p.z * 16;
  }, 1.15, [0, 0.6, 0]);
  o.body.occluder = f;
  o.glow.orb(sac, [0.33, 0.29, 0.33], lo ? 12 : 20, (p) => {
    tint(p, 0x18b880);
    const v = noise(p.x * 9, p.y * 9 + 4, p.z * 9);
    mixIn(p, 0x0a5c48, smooth(0.08, 0.0, Math.abs(v - 0.5)) * 0.7);
    mixIn(p, 0x80ffc0, smooth(0.62, 0.85, noise(p.x * 5 + 9, p.y * 5, p.z * 5)) * 0.6);
    p.glow = 0.55;
    p.rough = 0.12;
    p.rig[0] = 1;
  });
  o.glow.orb([0, 0.604, 0.86], [0.06, 0.06, 0.025], lo ? 6 : 9, eyePaint(0x18a070));
  // Ribs that hold the sac.
  for (const dz of [-0.2, 0.0, 0.19]) {
    const k = 1.07 * Math.sqrt(1 - (dz / 0.33) ** 2);
    const at = (deg: number, r: number) => pt(0.33 * k * Math.cos((deg * Math.PI) / 180), sac[1] + 0.29 * k * Math.sin((deg * Math.PI) / 180), sac[2] + dz, r);
    pair(o.body, [at(-34, 0.055), at(0, 0.044), at(36, 0.033), at(70, 0.005)], lo ? 5 : 7, lo ? 1 : 3, hornPaint(0x24504a, 0x8a9c80));
  }
  for (const s of [-1, 1]) o.glow.orb([s * 0.15, 0.765, 0.545], [0.045, 0.045, 0.045], lo ? 6 : 9, eyePaint(0x40ffb8));
  if (!lo) for (let i = 0; i < 4; i++) pair(o.body, [pt(0.05 + i * 0.03, 0.5 - i * 0.004, 0.6 - i * 0.06, 0.022), pt(0.08 + i * 0.045, 0.4, 0.66 - i * 0.07, 0.013), pt(0.07 + i * 0.05, 0.31 + i * 0.02, 0.62 - i * 0.07, 0.003)], 5, 2, hornPaint(0x2c4a44, 0x9a6a78, FEELER, 0.7));
  const leg = (phase: number, z: number, dir: number): LegSpec => ({
    pts: [pt(0.3, 0.5, z, 0.12), pt(0.56, 0.56, z + dir * 0.18, 0.085), pt(0.62, 0.26, z + dir * 0.28, 0.06), pt(0.66, 0.035, z + dir * 0.24, 0.07)],
    phase, skin: 0x2a5c54, dark: 0x0e2a2a, tip: 0xa8b090, seg: 8, toes: 3, pinch: 0.6,
  });
  addLegs(o, [leg(0, 0.2, 1), leg(Math.PI, -0.42, -0.8)], d, f);
};

const BLISTERS: [V3, number][] = [
  [[0.42, 1.2, 0.25], 0.16], [[-0.36, 1.26, -0.2], 0.18], [[0.1, 1.44, -0.1], 0.15], [[-0.5, 0.86, 0.36], 0.15],
  [[0.54, 0.8, -0.36], 0.17], [[0, 1.0, -0.66], 0.18], [[0.03, 1.18, 0.52], 0.13], [[-0.24, 1.3, 0.3], 0.09], [[0.32, 1.28, -0.36], 0.08], [[-0.62, 0.92, -0.14], 0.1],
];

/** A tick swollen to bursting: taut hide, sagging folds and blisters full of burning fluid. */
const bloater: Builder = (o, d) => {
  const lo = d === 'low';
  const bag = blend(0.16, ellipsoid(0, 0.86, -0.04, 0.63, 0.59, 0.64), ellipsoid(0, 0.62, 0.02, 0.6, 0.42, 0.58));
  const folds: Field = (x, y, z) => {
    const low = smooth(0.85, 0.45, y);
    return bag(x, y, z) + 0.02 * low * Math.sin(y * 42 + Math.sin(Math.atan2(x, z) * 5) * 1.2) + 0.018 * Math.sin(x * 9 + 1) * Math.sin(z * 8) * Math.sin(y * 7);
  };
  const rims = BLISTERS.map(([c, r]): Field => ellipsoid(c[0] * 0.83, 0.86 + (c[1] - 0.86) * 0.83, c[2] * 0.83, r * 1.22, r * 1.22, r * 1.22));
  const collar = blend(0.08, ...rims);
  const f = blend(
    0.09, folds, collar,
    blend(0.05, ellipsoid(0, 0.47, 0.62, 0.19, 0.15, 0.17), mirror(ball(0.1, 0.54, 0.7, 0.06)), ellipsoid(0, 0.42, 0.75, 0.11, 0.07, 0.07)),
  );
  o.body.sculpt(f, lo ? 0.11 : 0.068, (p) => {
    const b = blotch(p, 4);
    tint(p, 0x7a5a30);
    mixIn(p, 0xa88a58, smooth(0.0, 0.7, b) * 0.6);
    mixIn(p, 0x4a2410, smooth(0.0, 0.6, -b) * 0.7);
    mixIn(p, 0x3a2010, smooth(0.6, 0.25, p.y) * 0.6);
    // Veins.
    mixIn(p, 0x5c1c18, smooth(0.07, 0.0, Math.abs(noise(p.x * 5 + 2, p.y * 5, p.z * 5) - 0.5)) * 0.65);
    // Inflamed skin round the blisters.
    let near = 9;
    for (const [c, r] of BLISTERS) near = Math.min(near, Math.hypot(p.x - c[0], p.y - c[1], p.z - c[2]) / r);
    mixIn(p, 0x7c3018, smooth(1.7, 0.95, near) * 0.8);
    p.glow = 0.12 * smooth(1.35, 1.0, near);
    if (p.z > 0.58) mixIn(p, 0x2a160a, smooth(0.58, 0.68, p.z) * 0.8);
    p.rough = 0.34 + 0.25 * smooth(0.8, 0.4, p.y);
    under(p);
    p.rig[0] = 0.8 * smooth(0.6, 0.4, p.z);
  }, 1.15, [0, 0.8, 0]);
  o.body.occluder = f;
  for (const [c, r] of BLISTERS) {
    o.glow.orb(c, [r, r, r], lo ? 8 : 14, (p) => {
      tint(p, 0xf07810);
      mixIn(p, 0xffb840, smooth(0.45, 0.8, noise(p.x * 14, p.y * 14, p.z * 14)) * 0.7);
      p.glow = 0.6;
      p.rough = 0.12;
      p.rig[0] = 1.2;
    });
  }
  for (const s of [-1, 1]) o.glow.orb([s * 0.105, 0.56, 0.755], [0.03, 0.03, 0.03], lo ? 5 : 8, eyePaint(0xffa030));
  pair(o.body, [pt(0.06, 0.41, 0.76, 0.034), pt(0.12, 0.36, 0.86, 0.026), pt(0.05, 0.32, 0.94, 0.003)], lo ? 5 : 7, lo ? 1 : 2, hornPaint(0x2a160a, 0xc8a878, JAW));
  const leg = (phase: number, x: number, z: number, dir: number): LegSpec => ({
    pts: [pt(x * 0.75, 0.42, z * 0.8, 0.13), pt(x + 0.2, 0.38, z + dir * 0.12, 0.085), pt(x + 0.26, 0.17, z + dir * 0.18, 0.07), pt(x + 0.28, 0.035, z + dir * 0.2, 0.075)],
    phase, skin: 0x6a4420, dark: 0x2c180c, tip: 0xb09870, seg: 8, toes: 3, pinch: 0.5,
  });
  addLegs(o, [leg(0, 0.42, 0.34, 1), leg(Math.PI, 0.42, -0.36, -1)], d, f);
};

/** Living battering ram: shoulders like a bull, slabs of armour, a horned brow plate. */
const brute: Builder = (o, d) => {
  const lo = d === 'low';
  const hide = blend(
    0.14,
    ellipsoid(0, 0.8, 0.16, 0.5, 0.4, 0.42),
    ellipsoid(0, 0.7, -0.38, 0.4, 0.34, 0.42),
    mirror(ball(0.42, 0.68, 0.3, 0.22)),
    mirror(ball(0.36, 0.6, -0.46, 0.21)),
    ellipsoid(0, 0.66, 0.52, 0.3, 0.26, 0.24),
  );
  // Back armour follows the hide underneath: four shingles, each thickest at its rear edge, scalloped along the flanks.
  const RIDGE = 0.29;
  const shingles: Field = (x, y, z) => {
    const u = (0.5 - z) / RIDGE + x * x * 0.5;
    const s = u - Math.floor(u);
    const thick = 0.025 + 0.065 * (s < 0.86 ? s / 0.86 : (1 - s) / 0.14);
    const hem = 0.78 + 0.16 * (z > 0 ? -z : z) + 0.05 * Math.cos((s - 0.45) * 6.28);
    return Math.max(hide(x, y, z) - thick, (hem - y) * 0.8, z - 0.5, -0.78 - z);
  };
  const pauldron = mirror(placed(ellipsoid(0, 0, 0, 0.17, 0.23, 0.25), [0.5, 0.82, 0.3], [0, 0, -0.35]));
  const skull = blend(0.05, ellipsoid(0, 0.6, 0.74, 0.22, 0.17, 0.18), ellipsoid(0, 0.5, 0.86, 0.17, 0.09, 0.12), mirror(ball(0.24, 0.71, 0.74, 0.1)));
  const brow = placed(
    blend(0.05, ellipsoid(0, 0.02, 0, 0.25, 0.17, 0.075), mirror(ellipsoid(0.13, 0.1, 0.0, 0.1, 0.12, 0.06)), mirror(ellipsoid(0.1, -0.09, 0.02, 0.1, 0.05, 0.06)), bone([0, -0.1, 0.05], [0, 0.17, 0.03], 0.035, 0.03)),
    [0, 0.75, 0.86], [-0.65, 0, 0],
  );
  const plates = (x: number, y: number, z: number) => Math.min(pauldron(x, y, z), brow(x, y, z), shingles(x, y, z));
  const soft = blend(0.05, hide, skull);
  const f = blend(0.018, soft, plates);
  o.body.sculpt(f, lo ? 0.09 : 0.044, (p) => {
    const armour = smooth(0.012, -0.012, plates(p.x, p.y, p.z) - soft(p.x, p.y, p.z));
    const b = blotch(p, 5);
    tint(p, 0x662824);
    mixIn(p, 0x8c4a3c, smooth(0.1, 0.7, b) * 0.5);
    mixIn(p, 0x3c1010, smooth(0.0, 0.6, -b) * 0.7);
    if (armour > 0) {
      mixIn(p, 0x2a1312, armour);
      mixIn(p, 0x6a4a3c, armour * smooth(0.15, 0.7, p.edge) * 0.9);
      mixIn(p, 0x4c2420, armour * smooth(0.1, 0.6, blotch(p, 8)) * 0.6);
    }
    p.rough = 0.68 - 0.26 * armour;
    under(p);
    p.rig[0] = 0.25 * (1 - armour);
  }, 1.2, [0, 0.7, 0]);
  o.body.occluder = f;
  o.body.reach = 0.16;
  const horn = hornPaint(0x3a2420, 0xe0cfa8);
  pair(o.body, [pt(0.22, 0.74, 0.76, 0.1), pt(0.42, 0.8, 0.88, 0.085), pt(0.48, 0.86, 1.1, 0.055), pt(0.38, 1.02, 1.3, 0.006)], lo ? 7 : 12, lo ? 2 : 5, horn);
  pair(o.body, [pt(0.1, 0.52, 0.92, 0.04), pt(0.16, 0.48, 1.02, 0.034), pt(0.15, 0.6, 1.1, 0.004)], lo ? 5 : 8, lo ? 1 : 3, hornPaint(0x3a2420, 0xe0cfa8, JAW, 0.5));
  o.body.tube([pt(0, 0.86, 0.88, 0.055), pt(0, 0.95, 0.98, 0.036), pt(0, 1.06, 1.02, 0.004)], lo ? 6 : 9, lo ? 1 : 3, horn);
  // Studs along the back plates and shoulders.
  const studs: [V3, number][] = [[[0.17, 1.26, 0.1], 0.14], [[0.17, 1.17, -0.18], 0.14], [[0.15, 1.08, -0.46], 0.12], [[0.62, 0.96, 0.34], 0.14], [[0.64, 0.86, 0.18], 0.1]];
  for (const [c, l] of studs) {
    const out: V3 = [c[0] * 0.7, 0.8, -0.35];
    const k = l / Math.hypot(...out);
    pair(o.body, [pt(c[0] - out[0] * k * 0.6, c[1] - out[1] * k * 0.6, c[2] - out[2] * k * 0.6, l * 0.42), pt(c[0], c[1], c[2], l * 0.3), pt(c[0] + out[0] * k * 0.8, c[1] + out[1] * k * 0.7, c[2] + out[2] * k * 1.1, 0.004)], lo ? 5 : 8, lo ? 1 : 2, horn);
  }
  for (const s of [-1, 1]) {
    o.glow.orb([s * 0.135, 0.635, 0.905], [0.042, 0.03, 0.03], lo ? 6 : 10, eyePaint(0xff6a10));
    o.glow.orb([s * 0.19, 0.58, 0.875], [0.022, 0.018, 0.02], lo ? 5 : 8, eyePaint(0xff6a10));
  }
  const skin = 0x5a2320, dark = 0x2a0e0e, tip = 0xc8b48c;
  addLegs(o, [
    { pts: [pt(0.42, 0.7, 0.32, 0.23), pt(0.6, 0.46, 0.34, 0.155), pt(0.58, 0.26, 0.4, 0.14), pt(0.58, 0.06, 0.42, 0.155)], phase: 0, skin, dark, tip, seg: 12, toes: 4, pinch: 0.35 },
    { pts: [pt(0.36, 0.62, -0.44, 0.21), pt(0.52, 0.46, -0.36, 0.14), pt(0.5, 0.24, -0.48, 0.11), pt(0.5, 0.055, -0.44, 0.13)], phase: Math.PI + 0.35, skin, dark, tip, seg: 12, toes: 4, pinch: 0.35 },
  ], d, f);
};

/** The Matriarch: a vast segmented brood sac behind a crowned, many-eyed head. */
const boss: Builder = (o, d) => {
  const lo = d === 'low';
  const rings: Field[] = [];
  const RING: [number, number, number, number][] = [[-0.16, 0.86, 0.5, 0.42], [-0.42, 0.9, 0.56, 0.47], [-0.68, 0.86, 0.5, 0.42], [-0.92, 0.74, 0.36, 0.3]];
  for (const [z, y, rx, ry] of RING) rings.push(ellipsoid(0, y, z, rx, ry, 0.23));
  const sac = blend(0.045, ...rings);
  const thorax = blend(0.1, ellipsoid(0, 0.76, 0.24, 0.42, 0.34, 0.32), mirror(ball(0.34, 0.66, 0.4, 0.16)), mirror(ball(0.38, 0.64, 0.05, 0.16)), mirror(ball(0.34, 0.62, -0.26, 0.16)));
  const shield = clip(placed(ellipsoid(0, 0, 0, 0.4, 0.14, 0.34), [0, 1.0, 0.34], [-0.45, 0, 0]), (_x, y) => 0.92 - y, 0.03);
  const head = blend(
    0.06,
    ellipsoid(0, 0.68, 0.7, 0.25, 0.2, 0.26),
    ellipsoid(0, 0.6, 0.9, 0.17, 0.12, 0.14),
    mirror(ball(0.17, 0.75, 0.8, 0.1)),
    mirror(ellipsoid(0.13, 0.52, 0.92, 0.09, 0.08, 0.1)),
  );
  const soft = blend(0.05, sac, thorax, head);
  const f = blend(0.02, soft, shield);
  o.body.sculpt(f, lo ? 0.085 : 0.041, (p) => {
    const b = blotch(p, 7);
    const top = smooth(0.6, 0.95, p.y + p.ny * 0.15);
    tint(p, 0x6e6424);
    mixIn(p, 0x53561a, top);
    mixIn(p, 0x9a8c3a, smooth(0.1, 0.6, b) * 0.6);
    mixIn(p, 0x23240c, smooth(0.0, 0.6, -b) * 0.8);
    if (p.z > 0.05) mixIn(p, 0x26240e, 0.5 * smooth(0.05, 0.3, p.z));
    const hard = smooth(0.015, -0.01, shield(p.x, p.y, p.z) - soft(p.x, p.y, p.z));
    mixIn(p, 0x1c1a0a, hard * 0.85);
    mixIn(p, 0x8a7a40, hard * smooth(0.2, 0.7, p.edge) * 0.7);
    // Between the rings of the brood sac the skin is thin and lit from inside.
    if (p.z < 0) {
      let gap = 9;
      for (let i = 0; i < 3; i++) gap = Math.min(gap, Math.abs(p.z - (RING[i][0] + RING[i + 1][0]) / 2));
      const lit = smooth(0.05, 0.01, gap) * smooth(1.2, 0.85, p.y) * smooth(0.25, 0.6, noise(p.x * 6, p.y * 6, p.z * 3));
      mixIn(p, 0xd8c020, lit);
      p.glow = lit * 0.55;
    }
    p.rough = 0.5 - 0.16 * Math.max(hard, top);
    under(p);
    p.rig[0] = p.z < 0 ? 0.7 * smooth(0, -0.4, p.z) : 0;
  }, 1.35, [0, 0.7, 0]);
  o.body.occluder = f;
  o.body.reach = 0.16;
  const horn = hornPaint(0x2c2810, 0xe6dca8);
  // Crown: a fan of spines rising from the shield behind the head.
  for (let i = 0; i < 4; i++) {
    const a = 0.2 + i * 0.42;
    const sx = Math.sin(a), up = Math.cos(a);
    const L = 0.62 - i * 0.07;
    pair(o.body, [pt(sx * 0.3, 1.0 + up * 0.08, 0.3 - i * 0.02, 0.06), pt(sx * (0.3 + L * 0.5), 1.02 + up * L * 0.6, 0.27, 0.045), pt(sx * (0.3 + L * 0.72), 1.04 + up * L * 0.95, 0.36, 0.024), pt(sx * (0.3 + L * 0.78), 1.06 + up * L * 1.12, 0.48, 0.003)], lo ? 6 : 10, lo ? 1 : 3, horn);
  }
  // Spines down the brood sac.
  for (let i = 0; i < 4; i++) {
    const [z, y, , ry] = RING[i];
    pair(o.body, [pt(0.12, y + ry * 0.92, z, 0.045), pt(0.16, y + ry + 0.08, z - 0.06, 0.028), pt(0.2, y + ry + 0.15, z - 0.17, 0.003)], lo ? 5 : 8, lo ? 1 : 2, horn);
    pair(o.body, [pt(RING[i][2] * 0.88, y + 0.17, z, 0.04), pt(RING[i][2] + 0.05, y + 0.24, z - 0.06, 0.025), pt(RING[i][2] + 0.12, y + 0.28, z - 0.17, 0.003)], lo ? 5 : 8, lo ? 1 : 2, horn);
  }
  pair(o.body, [pt(0.13, 0.52, 0.94, 0.075), pt(0.29, 0.47, 1.08, 0.065), pt(0.29, 0.43, 1.28, 0.04), pt(0.08, 0.41, 1.4, 0.005)], lo ? 7 : 12, lo ? 2 : 5, hornPaint(0x2c2810, 0xe6dca8, JAW));
  pair(o.body, [pt(0.06, 0.48, 1.0, 0.04), pt(0.12, 0.4, 1.1, 0.032), pt(0.04, 0.35, 1.19, 0.004)], lo ? 5 : 8, lo ? 1 : 3, hornPaint(0x2c2810, 0xc8b878, JAW, 0.6));
  for (const s of [-1, 1]) {
    const eyes: [number, number, number, number][] = [[0.1, 0.8, 0.905, 0.05], [0.185, 0.815, 0.865, 0.042], [0.245, 0.77, 0.81, 0.034], [0.07, 0.72, 0.985, 0.028], [0.14, 0.72, 0.965, 0.026], [0.2, 0.72, 0.91, 0.024]];
    for (const [x, y, z, r] of eyes) o.glow.orb([s * x, y, z], [r, r, r], lo ? 6 : 11, eyePaint(0xfff030));
    // Breathing holes glow along the flanks.
    for (let i = 0; i < 4; i++) {
      const [z, y, rx] = RING[i];
      o.glow.orb([s * rx * 0.93, y - 0.12, z], [0.03, 0.055, 0.045], lo ? 6 : 10, eyePaint(0xd8b820));
    }
  }
  const leg = (phase: number, hz: number, kz: number, fz: number, reach: number): LegSpec => ({
    pts: [pt(0.34, 0.64, hz, 0.12), pt(0.72 * reach, 0.98, kz, 0.085), pt(0.98 * reach, 0.46, (kz + 2 * fz) / 3, 0.055), pt(1.16 * reach, 0.012, fz, 0.012)],
    phase, skin: 0x5a521c, dark: 0x1e1c0a, tip: 0xc8b878, spurs: [-0.05, 0.2, 0.5], spur: 0.12, seg: 11,
  });
  addLegs(o, [leg(0, 0.4, 0.62, 0.86, 0.92), leg(Math.PI, 0.05, 0.05, 0.05, 1.02), leg(0.25, -0.26, -0.5, -0.78, 0.96)], d, f);
};

const BUILDERS: Record<AlienKind, Builder> = { crawler, skitter, spitter, bloater, brute, boss };

/** All models face +Z, stand on y = 0 and are roughly one metre long before scaling. */
export function buildAlienGeometry(kind: AlienKind, detail: Detail = 'high'): AlienGeo {
  const o: Parts = { body: new MeshBuilder(), legsA: new MeshBuilder(), legsB: new MeshBuilder(), glow: new MeshBuilder() };
  BUILDERS[kind](o, detail);
  const merged = new MeshBuilder().add(o.body).add(o.legsA).add(o.legsB).add(o.glow);
  return { body: o.body.build(), legsA: o.legsA.build(), legsB: o.legsB.build(), glow: o.glow.build(), merged: merged.build(), height: ALIEN_HEIGHT[kind] };
}
