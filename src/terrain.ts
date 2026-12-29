import { R } from './config';

/**
 * The shape of the rock: a height in metres relative to R for every direction.
 * The full formula runs once, at load, into a cube-map table; gameplay reads the
 * table, because every alien, bolt and falling particle asks every frame.
 */

/** Bounds of the relief in metres. `MAX_HEIGHT` also lets callers skip lookups high above ground. */
export const MIN_HEIGHT = -4;
export const MAX_HEIGHT = 4.5;

type Dir = readonly [number, number, number];
const unit = (x: number, y: number, z: number): Dir => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};
const dot = (a: Dir, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;

const hash = (x: number, y: number, z: number): number => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Trilinear value noise, 0..1. */
export function noise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const a = i & 1, b = (i >> 1) & 1, c = i >> 2;
    sum += hash(xi + a, yi + b, zi + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
  }
  return sum;
}

export interface Crater {
  n: Dir;
  /** radius to the rim crest, metres */
  r: number;
  depth: number;
  rim: number;
}

/** The first three are the broad ones, with glowing floors; the rest are pockmarks. */
export const CRATERS: readonly Crater[] = [
  { n: unit(-0.3, 0.72, -0.62), r: 6, depth: 1.7, rim: 0.45 },
  { n: unit(0.9, -0.3, 0.32), r: 7, depth: 1.6, rim: 0.4 },
  { n: unit(-0.35, -0.8, 0.45), r: 5.8, depth: 1.6, rim: 0.45 },
  { n: unit(0.55, 0.75, 0.35), r: 2.1, depth: 0.29, rim: 0.1 },
  { n: unit(-0.8, 0.45, 0.35), r: 1.8, depth: 0.25, rim: 0.1 },
  { n: unit(0.2, -0.35, -0.9), r: 2.3, depth: 0.32, rim: 0.1 },
  { n: unit(-0.85, -0.35, -0.3), r: 1.9, depth: 0.27, rim: 0.1 },
  { n: unit(0.4, -0.85, -0.35), r: 2.2, depth: 0.31, rim: 0.1 },
  { n: unit(0.05, 0.3, 0.95), r: 1.7, depth: 0.24, rim: 0.1 },
];

/** Ridge (+) and valley (-): a stretch of great circle from `a` to `b` with a rounded cross-section. */
const FOLDS = [
  { a: unit(0.75, 0.62, -0.2), b: unit(0.62, -0.1, -0.78), h: 2.3, w: 3.4 },
  { a: unit(-0.55, -0.05, -0.83), b: unit(-0.3, -0.88, -0.35), h: 2, w: 3.2 },
  { a: unit(-0.75, 0.35, 0.55), b: unit(0.35, 0.1, 0.93), h: -1.8, w: 3.4 },
];
const MESA = { n: unit(-0.9, 0.3, -0.32), top: 2, skirt: 6.5, h: 1.9 };
/** The rock is longer along one axis and pinched along another. */
const LONG = unit(0.5, 0.15, -0.85);
const PINCH = unit(0.45, 0.8, 0.4);

const arc = (d: number) => R * Math.acos(Math.min(1, Math.max(-1, d)));

/** Distance in metres from a direction to the segment a-b, measured along the surface. */
function foldDistance(a: Dir, b: Dir, x: number, y: number, z: number): number {
  // Closest point on the chord is close enough to the arc for these lengths.
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz)));
  const cx = a[0] + dx * t, cy = a[1] + dy * t, cz = a[2] + dz * t;
  const l = Math.hypot(cx, cy, cz);
  return arc((cx * x + cy * y + cz * z) / l);
}

/** The exact height formula for a unit direction. Slow; use `heightAt`. */
export function sculpt(x: number, y: number, z: number): number {
  const long = dot(LONG, x, y, z), pinch = dot(PINCH, x, y, z);
  let h = -0.1 + 2.3 * (long * long - 1 / 3) - 1.7 * (pinch * pinch - 1 / 3);
  h += (noise(x * 1.7 + 5.3, y * 1.7 + 8.1, z * 1.7 + 2.7) - 0.5) * 2.1;
  h += (noise(x * 3.6 + 31.2, y * 3.6 + 17.4, z * 3.6 + 40.9) - 0.5) * 0.45;
  h += (noise(x * 7.5 + 71.2, y * 7.5 + 57.4, z * 7.5 + 90.9) - 0.5) * 0.1;
  for (const c of CRATERS) {
    const q = arc(dot(c.n, x, y, z)) / c.r;
    if (q < 1) h -= c.depth * (1 - q * q) ** 2;
    if (q < 2.6) h += c.rim * Math.exp(-(((q - 1) / 0.5) ** 2));
  }
  for (const f of FOLDS) h += f.h * Math.exp(-((foldDistance(f.a, f.b, x, y, z) / f.w) ** 2) / 1.6);
  const m = (arc(dot(MESA.n, x, y, z)) - MESA.top) / MESA.skirt;
  h += MESA.h * (1 - fade(Math.min(1, Math.max(0, m))));
  return h;
}

const N = 96;
const STRIDE = N + 1;
const table = bake();

function bake(): Float32Array {
  const t = new Float32Array(6 * STRIDE * STRIDE);
  let i = 0;
  for (let face = 0; face < 6; face++) {
    const s = face & 1 ? -1 : 1;
    for (let iv = 0; iv <= N; iv++) {
      for (let iu = 0; iu <= N; iu++) {
        const u = (iu / N) * 2 - 1, v = (iv / N) * 2 - 1;
        const l = Math.sqrt(1 + u * u + v * v);
        const x = (face < 2 ? s : u) / l;
        const y = (face < 2 ? u : face < 4 ? s : v) / l;
        const z = (face < 4 ? v : s) / l;
        t[i++] = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, sculpt(x, y, z)));
      }
    }
  }
  return t;
}

/** Terrain height above R in the direction (x, y, z), which need not be normalised. */
export function heightAt(x: number, y: number, z: number): number {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  let face: number, m: number, u: number, v: number;
  if (ax >= ay && ax >= az) {
    if (ax === 0) return 0;
    face = x > 0 ? 0 : 1; m = ax; u = y; v = z;
  } else if (ay >= az) {
    face = y > 0 ? 2 : 3; m = ay; u = x; v = z;
  } else {
    face = z > 0 ? 4 : 5; m = az; u = x; v = y;
  }
  // Neighbouring faces share their edge samples, so the result is continuous across seams.
  const fu = (u / m + 1) * 0.5 * N, fv = (v / m + 1) * 0.5 * N;
  const iu = Math.min(N - 1, fu | 0), iv = Math.min(N - 1, fv | 0);
  const du = fu - iu, dv = fv - iv;
  const i = (face * STRIDE + iv) * STRIDE + iu;
  const a = table[i] + (table[i + 1] - table[i]) * du;
  const b = table[i + STRIDE] + (table[i + STRIDE + 1] - table[i + STRIDE]) * du;
  return a + (b - a) * dv;
}
