import * as THREE from 'three';

/**
 * Procedural textures for the effects, computed straight into byte arrays: no
 * canvas, no assets, the same result on every load. Each is built on first use.
 */

const PERM = 256;
const lattice = new Float32Array(PERM * PERM);
{
  let s = 0x2f6e2b1;
  for (let i = 0; i < lattice.length; i++) {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    lattice[i] = ((s ^ (s >>> 13)) >>> 0) / 4294967296;
  }
}

/** Smooth 2D value noise, 0..1. Repeats every `wrap` cells (a power of two up to 256). */
export function noise2(x: number, y: number, wrap = PERM): number {
  const xi = Math.floor(x), yi = Math.floor(y), m = wrap - 1;
  let u = x - xi, v = y - yi;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  const x0 = xi & m, x1 = (xi + 1) & m, y0 = (yi & m) * PERM, y1 = ((yi + 1) & m) * PERM;
  const a = lattice[y0 + x0], b = lattice[y1 + x0];
  return (a + (lattice[y0 + x1] - a) * u) * (1 - v) + (b + (lattice[y1 + x1] - b) * u) * v;
}

/** Fractal noise, 0..1. */
export function fbm(x: number, y: number, octaves: number, wrap = PERM): number {
  let sum = 0, amp = 0.5, total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x, y, wrap);
    total += amp;
    amp *= 0.5;
    x = x * 2 + 17;
    y = y * 2 + 41;
    wrap = Math.min(PERM, wrap * 2);
  }
  return sum / total;
}

const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const step = (a: number, b: number, x: number) => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lower-left corner of cell `i` of a `grid` x `grid` atlas, in UV units. */
export function cellUv(i: number, grid: number): [number, number] {
  return [(i % grid) / grid, Math.floor(i / grid) / grid];
}

/** One atlas cell while it is being painted. */
interface Cell {
  /** relief, from which the normals are derived */
  h: Float32Array;
  /** free channel: heat pattern of particles, thickness of fluid, embers in soot */
  d: Float32Array;
  a: Float32Array;
}

function buildAtlas(size: number, grid: number, bump: number, paint: (i: number, c: Cell, n: number) => void): THREE.DataTexture {
  const n = size / grid;
  const data = new Uint8Array(size * size * 4);
  const c: Cell = { h: new Float32Array(n * n), d: new Float32Array(n * n), a: new Float32Array(n * n) };
  const k = (bump * n) / 2;
  for (let i = 0; i < grid * grid; i++) {
    c.h.fill(0);
    c.d.fill(0);
    c.a.fill(0);
    paint(i, c, n);
    const ox = (i % grid) * n, oy = Math.floor(i / grid) * n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const p = y * n + x;
        // The outermost texels stay clear, so cells do not bleed into each other.
        const edge = x < 2 || y < 2 || x > n - 3 || y > n - 3;
        const nx = edge ? 0 : (c.h[p - 1] - c.h[p + 1]) * k;
        const ny = edge ? 0 : (c.h[p - n] - c.h[p + n]) * k;
        const l = 127 / Math.sqrt(nx * nx + ny * ny + 1);
        const o = ((oy + y) * size + ox + x) * 4;
        data[o] = 128 + nx * l;
        data[o + 1] = 128 + ny * l;
        data[o + 2] = sat(c.d[p]) * 255;
        data[o + 3] = edge ? 0 : sat(c.a[p]) * 255;
      }
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Cells of the particle atlas; ranges are [first, how many variants]. */
export const PARTICLE_GRID = 4;
export const SPRITE = {
  puff: [0, 4],
  flame: [4, 2],
  glow: [6, 1],
  streak: [7, 1],
  flare: [8, 1],
  drops: [9, 2],
  drop: [11, 1],
  mist: [12, 1],
  chip: [13, 2],
  dust: [15, 1],
} as const satisfies Record<string, readonly [number, number]>;

/** Sprites for `Particles`. RG normal, B heat pattern, A density. */
function paintSprite(i: number, c: Cell, n: number): void {
  const each = (f: (u: number, v: number, p: number) => void) => {
    for (let y = 0, p = 0; y < n; y++) for (let x = 0; x < n; x++, p++) f(((x + 0.5) / n) * 2 - 1, ((y + 0.5) / n) * 2 - 1, p);
  };
  const s = i * 23.7;
  if (i < 4) {
    each((u, v, p) => {
      const wx = noise2(u * 2 + s, v * 2 + 9) - 0.5, wy = noise2(u * 2 + 31, v * 2 + s) - 0.5;
      const f = fbm(u * 2.6 + s + wx * 0.8, v * 2.6 + 5 + wy * 0.8, 5);
      const r = Math.hypot(u, v);
      const body = 1 - r + (f - 0.5) * 1.15;
      c.a[p] = step(0.04, 0.62, body) * step(1, 0.8, r) * (0.55 + 0.45 * f);
      c.h[p] = Math.sqrt(sat(1 - r * r)) * 0.4 + f * 0.16;
      c.d[p] = sat((f - 0.25) * 1.7) * 0.75 + sat(1 - r * 1.2) * 0.35;
    });
  } else if (i < 6) {
    each((u, v, p) => {
      const t = (v + 1) / 2;
      const bend = (noise2(s, v * 1.8 + s) - 0.5) * 1.1 * t + (noise2(s + 7, v * 5) - 0.5) * 0.3 * t;
      const w = 0.62 * Math.sqrt(sat(t * 5)) * (1 - t) ** 0.65 + 0.02;
      const f = fbm(u * 3 + s, v * 1.7 + s, 4);
      const q = Math.abs(u + bend) / w + (f - 0.5) * 0.9;
      c.a[p] = step(1.05, 0.25, q) * step(1, 0.75, t) * step(0, 0.12, t);
      c.d[p] = sat(1.15 - q * 0.6 - t * 0.55 + (f - 0.5) * 0.6);
      c.h[p] = f * 0.5;
    });
  } else if (i === 6) {
    each((u, v, p) => {
      const r = Math.hypot(u, v);
      c.a[p] = sat(Math.exp(-r * r * 7) * 0.75 + Math.exp(-r * r * 60) * 0.5) * step(1, 0.6, r);
      c.d[p] = 1;
    });
  } else if (i === 7) {
    each((u, v, p) => {
      const taper = step(-1, 0.5, v) * step(1, 0.72, v);
      c.a[p] = (Math.exp(-((u * 9) ** 2)) + Math.exp(-((u * 3.2) ** 2)) * 0.22) * taper * step(1, 0.7, Math.abs(u));
      c.d[p] = 1;
    });
  } else if (i === 8) {
    each((u, v, p) => {
      const r = Math.hypot(u, v), t = Math.atan2(v, u);
      const ray = noise2(Math.cos(t) * 3 + 60, Math.sin(t) * 3 + 60);
      const spikes = Math.abs(Math.cos(t * 2.5 + 0.4)) ** 14 * (0.3 + ray);
      c.a[p] = sat(Math.exp(-r * r * 16) + spikes * Math.exp(-r * 3.4) + 0.35 * Math.exp(-r * r * 5)) * step(1, 0.55, r);
      c.d[p] = 1;
    });
  } else if (i < 12) {
    // Fluid held together by surface tension: beads, or a single stretched drop.
    const rnd = rng(i * 77 + 5);
    const beads: number[][] = [];
    if (i === 11) for (let k = 0; k < 7; k++) beads.push([0, -0.5 + k * 0.2, 0.42 * (1 - k * 0.12)]);
    else for (let k = 0; k < 16; k++) {
      const t = rnd() * 6.283, d = Math.sqrt(rnd()) * 0.72;
      beads.push([Math.cos(t) * d, Math.sin(t) * d, 0.07 + 0.2 * rnd() ** 2.2 * (1.1 - d)]);
    }
    each((u, v, p) => {
      let f = 0;
      for (const b of beads) {
        const q = ((u - b[0]) ** 2 + (v - b[1]) ** 2) / (b[2] * b[2] * 2);
        if (q < 1) f += (1 - q) ** 2;
      }
      f *= 1 - step(0.82, 0.97, Math.hypot(u, v));
      c.a[p] = step(0.16, 0.34, f);
      c.h[p] = Math.sqrt(sat(f)) * 0.55;
      c.d[p] = sat(f);
    });
  } else if (i === 12) {
    each((u, v, p) => {
      const r = Math.hypot(u, v);
      const f = fbm(u * 3 + s, v * 3 + s, 4), g = noise2(u * 13 + 40, v * 13 + 3);
      c.a[p] = step(0.1, 0.8, 1 - r + (f - 0.5) * 1.5) * (0.3 + 0.7 * step(0.35, 0.8, g * 0.6 + f * 0.5)) * step(1, 0.75, r);
      c.h[p] = f * 0.3;
      c.d[p] = f;
    });
  } else if (i < 15) {
    // Chipped stone: a polygon with a few flat faces.
    const rnd = rng(i * 91);
    const cuts = Array.from({ length: 7 }, (_, k) => [(k / 7) * 6.283 + rnd() * 0.6, 0.42 + rnd() * 0.35]);
    const faces = Array.from({ length: 5 }, () => [rnd() - 0.5, rnd() - 0.5, rnd() * 0.5]);
    each((u, v, p) => {
      let m = 1;
      for (const [t, d] of cuts) m = Math.min(m, d - (u * Math.cos(t) + v * Math.sin(t)));
      let h = m * 1.4;
      for (const [x, y, z] of faces) h = Math.min(h, 0.35 + z * 0.5 + x * u * 1.6 + y * v * 1.6);
      c.a[p] = step(0, 0.05, m);
      c.h[p] = h + noise2(u * 9 + s, v * 9) * 0.05;
      c.d[p] = 0.5;
    });
  } else {
    each((u, v, p) => {
      const r = Math.hypot(u, v);
      const f = fbm(u * 2.3 + s, v * 2.3 + s, 4);
      c.a[p] = step(0, 1, (1 - r) * 1.1 + (f - 0.55) * 0.9) * step(1, 0.6, r) * (0.4 + 0.6 * f);
      c.h[p] = Math.sqrt(sat(1 - r * r)) * 0.3 + f * 0.1;
      c.d[p] = f;
    });
  }
}

export const DECAL_GRID = 4;
export type SplatKind = 'pool' | 'spatter' | 'drops' | 'soot';
/** First atlas cell of each kind; every kind has four variants. */
export const SPLAT: Record<SplatKind, number> = { pool: 0, spatter: 4, drops: 8, soot: 12 };

/** Splats for `Decals`. RG normal, B thickness of the fluid (or embers), A coverage. Spatter flies toward +V. */
function paintSplat(i: number, c: Cell, n: number): void {
  const rnd = rng(i * 131 + 7);
  const f = c.d;
  /** Soft blob with radii (rx, ry), its long axis turned by `t` from +V. */
  const blob = (x: number, y: number, rx: number, ry: number, t = 0, k = 1) => {
    const R = Math.max(rx, ry), cs = Math.cos(t), sn = Math.sin(t);
    const x0 = Math.max(0, Math.floor(((x - R + 1) / 2) * n)), x1 = Math.min(n - 1, Math.ceil(((x + R + 1) / 2) * n));
    const y0 = Math.max(0, Math.floor(((y - R + 1) / 2) * n)), y1 = Math.min(n - 1, Math.ceil(((y + R + 1) / 2) * n));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const dx = ((px + 0.5) / n) * 2 - 1 - x, dy = ((py + 0.5) / n) * 2 - 1 - y;
        const a = (dx * cs - dy * sn) / rx, b = (dx * sn + dy * cs) / ry;
        const q = a * a + b * b;
        if (q < 1) f[py * n + px] += k * (1 - q) ** 2;
      }
    }
  };
  if (i >= 12) {
    for (let y = 0, p = 0; y < n; y++) {
      for (let x = 0; x < n; x++, p++) {
        const u = ((x + 0.5) / n) * 2 - 1, v = ((y + 0.5) / n) * 2 - 1, r = Math.hypot(u, v), t = Math.atan2(v, u);
        const rays = noise2(Math.cos(t) * 4 + i * 9, Math.sin(t) * 4 + 50);
        const g = fbm(u * 3.5 + i * 11, v * 3.5 + 3, 5);
        const body = 1 - r * (1.05 + (rays - 0.5) * 0.7) + (g - 0.5) * 0.55;
        c.a[p] = step(0, 0.75, body) * (0.6 + 0.4 * g) * step(1, 0.85, r);
        c.h[p] = g * 0.12;
        c.d[p] = step(0.62, 0.8, fbm(u * 9 + 70, v * 9 + i * 5, 3)) * step(0.35, 0.8, body);
      }
    }
    return;
  }
  if (i < 4) {
    blob(0, 0, 0.62, 0.5 + rnd() * 0.15, rnd() * 3, 1.5);
    for (let k = 0; k < 7; k++) {
      const t = rnd() * 6.283, d = 0.22 + rnd() * 0.22;
      blob(Math.cos(t) * d, Math.sin(t) * d, 0.2 + rnd() * 0.16, 0.2 + rnd() * 0.16, 0, 0.9);
    }
    for (let k = 0; k < 13; k++) {
      // Thin arms thrown outward, each ending in a bead.
      const t = rnd() * 6.283, d = 0.5 + rnd() * 0.22, l = 0.1 + rnd() * 0.16, w = 0.03 + rnd() * 0.035;
      blob(Math.sin(t) * d, Math.cos(t) * d, w, l, t, 0.8);
      const e = Math.min(0.9, d + l * 0.8);
      blob(Math.sin(t) * e, Math.cos(t) * e, w * 1.2, w * 1.6, t, 1);
    }
    for (let k = 0; k < 24; k++) {
      const t = rnd() * 6.283, d = 0.55 + rnd() * 0.36, r = 0.015 + 0.04 * rnd() ** 2;
      blob(Math.sin(t) * d, Math.cos(t) * d, r, r * (1 + rnd()), t, 1);
    }
  } else if (i < 8) {
    blob(0, -0.55, 0.3, 0.32, 0, 1.4);
    for (let k = 0; k < 62; k++) {
      const far = rnd(), t = (rnd() + rnd() - 1) * 0.75 * (1 - far * 0.35);
      const d = 0.15 + far * 1.4, w = (0.022 + 0.06 * rnd() ** 2) * (1.2 - far * 0.6);
      const x = Math.sin(t) * d, y = -0.65 + Math.cos(t) * d;
      if (Math.abs(x) < 0.88 && y < 0.88) blob(x, y, w, w * (1.8 + 4 * rnd() * (1 - far * 0.4)), t, 1);
    }
  } else {
    for (let k = 0; k < 44; k++) {
      const t = rnd() * 6.283, d = Math.sqrt(rnd()) * 0.85, r = 0.02 + 0.15 * rnd() ** 4;
      blob(Math.sin(t) * d, Math.cos(t) * d, r, r * (1 + rnd() * 0.8), t, 1.1);
    }
  }
  // The rock's grain breaks up the outline and lets thin fluid pool unevenly.
  for (let y = 0, p = 0; y < n; y++) {
    for (let x = 0; x < n; x++, p++) {
      if (f[p] <= 0) continue;
      const u = x / n, v = y / n;
      const g = fbm(u * 14 + i * 3, v * 14 + 8, 3) - 0.5;
      const w = f[p] + g * 0.42 * Math.min(1, f[p] * 4);
      c.a[p] = step(0.13, 0.27, w);
      // Steep at the rim, almost level inside, as a meniscus is.
      c.h[p] = (step(0.1, 0.75, w) * 0.075 + g * 0.018) * c.a[p];
      f[p] = step(0.12, 1.25, w);
    }
  }
}

/** An alien's display colour as the colour of its blood: same hue, but deep and a little muddy, as pigment in fluid is. Linear, in place. */
export function bloodTone(c: THREE.Color): THREE.Color {
  const grey = c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
  return c.setRGB((c.r * 0.8 + grey * 0.2 + 0.012) * 0.5, (c.g * 0.8 + grey * 0.2 + 0.004) * 0.5, (c.b * 0.8 + grey * 0.2 + 0.004) * 0.5);
}

const cache = new Map<string, THREE.DataTexture>();
/** Milliseconds spent generating effect textures so far. */
export const fxTextureStats = { ms: 0 };

function cached(key: string, make: () => THREE.DataTexture): THREE.DataTexture {
  let t = cache.get(key);
  if (!t) {
    const t0 = performance.now();
    t = make();
    fxTextureStats.ms += performance.now() - t0;
    cache.set(key, t);
  }
  return t;
}

export const particleAtlas = (low: boolean) => cached(`p${low}`, () => buildAtlas(low ? 256 : 512, PARTICLE_GRID, 1, paintSprite));

export const decalAtlas = (low: boolean) =>
  cached(`d${low}`, () => {
    const t = buildAtlas(low ? 512 : 1024, DECAL_GRID, 1, paintSplat);
    t.anisotropy = 4;
    return t;
  });

/** Tileable. RGB an ordinary normal map of soft lumps, A cloudy noise. */
export const grainTexture = () =>
  cached('grain', () => {
    const n = 128;
    const h = new Float32Array(n * n);
    const data = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = fbm((x / n) * 8, (y / n) * 8, 4, 8);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const w = (a: number, b: number) => h[((b + n) % n) * n + ((a + n) % n)];
        const nx = (w(x - 1, y) - w(x + 1, y)) * 9, ny = (w(x, y - 1) - w(x, y + 1)) * 9;
        const l = 127 / Math.sqrt(nx * nx + ny * ny + 1);
        const o = (y * n + x) * 4;
        data[o] = 128 + nx * l;
        data[o + 1] = 128 + ny * l;
        data[o + 2] = 128 + l;
        data[o + 3] = sat((w(x, y) - 0.5) * 1.7 + 0.5) * 255;
      }
    }
    const t = new THREE.DataTexture(data, n, n);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  });
