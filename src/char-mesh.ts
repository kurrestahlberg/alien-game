import * as THREE from 'three';

/**
 * The modelling kit behind every character. Forms are sculpted as signed
 * distance fields (smooth unions of simple shapes), polygonised once with
 * surface nets, and combined with swept tubes for limbs, horns and barrels.
 * Everything a texture would normally hold (albedo, occlusion, roughness,
 * metalness, wear, rigging weights) is baked into vertex attributes.
 */

export type V3 = [number, number, number];
export type Field = (x: number, y: number, z: number) => number;

// ---------------------------------------------------------------- fields

export const ellipsoid = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): Field => (x, y, z) => {
  const ax = (x - cx) / rx, ay = (y - cy) / ry, az = (z - cz) / rz;
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
  if (k0 < 1e-4) return -Math.min(rx, ry, rz);
  const bx = ax / rx, by = ay / ry, bz = az / rz;
  return (k0 * (k0 - 1)) / Math.sqrt(bx * bx + by * by + bz * bz);
};

export const ball = (cx: number, cy: number, cz: number, r: number): Field => (x, y, z) =>
  Math.sqrt((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) - r;

/** Round cone from `a` (radius ra) to `b` (radius rb). */
export const bone = (a: V3, b: V3, ra: number, rb: number): Field => {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const inv = 1 / (dx * dx + dy * dy + dz * dz);
  return (x, y, z) => {
    const px = x - a[0], py = y - a[1], pz = z - a[2];
    const t = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) * inv));
    return Math.sqrt((px - dx * t) ** 2 + (py - dy * t) ** 2 + (pz - dz * t) ** 2) - (ra + (rb - ra) * t);
  };
};

/** Box with half sizes and bevel radius `r`. */
export const slab = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, r: number): Field => (x, y, z) => {
  const qx = Math.abs(x - cx) - hx + r, qy = Math.abs(y - cy) - hy + r, qz = Math.abs(z - cz) - hz + r;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
};

/** Cylinder along an axis (0 = x, 1 = y, 2 = z), half length `h`, bevel `b`. */
export const drum = (cx: number, cy: number, cz: number, axis: 0 | 1 | 2, r: number, h: number, b = 0.008): Field => (x, y, z) => {
  x -= cx;
  y -= cy;
  z -= cz;
  const along = axis === 0 ? x : axis === 1 ? y : z;
  const rad = axis === 0 ? Math.sqrt(y * y + z * z) : axis === 1 ? Math.sqrt(x * x + z * z) : Math.sqrt(x * x + y * y);
  const qx = rad - r + b, qy = Math.abs(along) - h + b;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - b;
};

const smin2 = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Union with a fillet of size `k`. */
export const blend = (k: number, ...fs: Field[]): Field => (x, y, z) => {
  let d = fs[0](x, y, z);
  for (let i = 1; i < fs.length; i++) d = smin2(d, fs[i](x, y, z), k);
  return d;
};
/** `a` with `b` carved away. */
export const carve = (a: Field, b: Field, k = 0.01): Field => (x, y, z) => -smin2(-a(x, y, z), b(x, y, z), k);
export const clip = (a: Field, b: Field, k = 0.01): Field => (x, y, z) => -smin2(-a(x, y, z), -b(x, y, z), k);
export const inflate = (a: Field, r: number): Field => (x, y, z) => a(x, y, z) - r;
/** `a` with a V-shaped panel line wherever `line` (distance to the line) nears zero. */
export const engrave = (a: Field, line: Field, depth = 0.008, width = 0.01): Field => (x, y, z) => {
  const d = a(x, y, z);
  return Math.abs(d) > 0.05 ? d : d + depth * Math.max(0, 1 - Math.max(0, line(x, y, z)) / width);
};
/** Symmetric in x: only the +x half is evaluated. */
export const mirror = (a: Field): Field => (x, y, z) => a(Math.abs(x), y, z);

const _e = new THREE.Euler();
const _m = new THREE.Matrix4();

/** `a`, modelled around the origin, rotated by `rot` and moved to `pos`. */
export const placed = (a: Field, pos: V3, rot: V3 = [0, 0, 0]): Field => {
  const e = _m.makeRotationFromEuler(_e.set(rot[0], rot[1], rot[2])).elements.slice();
  return (x, y, z) => {
    x -= pos[0];
    y -= pos[1];
    z -= pos[2];
    return a(e[0] * x + e[1] * y + e[2] * z, e[4] * x + e[5] * y + e[6] * z, e[8] * x + e[9] * y + e[10] * z);
  };
};

// ---------------------------------------------------------------- noise

const hash = (x: number, y: number, z: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
/** Smooth value noise, 0..1. */
export function noise(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx *= fx * (3 - 2 * fx);
  fy *= fy * (3 - 2 * fy);
  fz *= fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const row = (j: number, k: number) => l(hash(ix, iy + j, iz + k), hash(ix + 1, iy + j, iz + k), fx);
  return l(l(row(0, 0), row(1, 0), fy), l(row(0, 1), row(1, 1), fy), fz);
}
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------- vertex data

/**
 * What a painter fills in for one vertex. `surf` and `rig` are shared by two
 * material families (see char-materials.ts):
 *   aliens: surf = occlusion, roughness, glow, plate strength
 *           rig  = motion weight, gait phase, motion code, plate coordinate
 *   suits:  surf = occlusion, roughness, glow, metalness
 *           rig  = edge wear, cloth, -, -
 */
export interface Paint {
  /** position, normal */
  x: number; y: number; z: number;
  nx: number; ny: number; nz: number;
  /** 0 at the start of a tube, 1 at its tip (tubes only) */
  t: number;
  /** convexity, about 1 on a crisp edge, negative in creases (sculpts only) */
  edge: number;
  /** linear colour */
  r: number; g: number; b: number;
  ao: number;
  rough: number;
  glow: number;
  /** plate strength (aliens) or metalness (suits) */
  extra: number;
  rig: [number, number, number, number];
}
export type Painter = (p: Paint) => void;

const _col = new THREE.Color();
/** Cached hex → linear RGB. */
const linear = new Map<number, V3>();
export function rgb(hex: number): V3 {
  let c = linear.get(hex);
  if (!c) {
    _col.set(hex);
    linear.set(hex, (c = [_col.r, _col.g, _col.b]));
  }
  return c;
}
export function tint(p: Paint, hex: number, gain = 1): void {
  const c = rgb(hex);
  p.r = c[0] * gain;
  p.g = c[1] * gain;
  p.b = c[2] * gain;
}
/** Mix `amount` of `hex` into the current colour. */
export function mixIn(p: Paint, hex: number, amount: number): void {
  const c = rgb(hex);
  const a = Math.min(1, Math.max(0, amount));
  p.r += (c[0] - p.r) * a;
  p.g += (c[1] - p.g) * a;
  p.b += (c[2] - p.b) * a;
}

export interface TubePoint {
  p: V3;
  r: number;
}

/** Growable mesh with the characters' vertex layout. */
export class MeshBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private surf: number[] = [];
  private rigs: number[] = [];
  private idx: number[] = [];
  private paint: Paint = { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, t: 0, edge: 0, r: 1, g: 1, b: 1, ao: 1, rough: 0.6, glow: 0, extra: 0, rig: [0, 0, 0, 0] };
  /** if set, tubes and spheres darken where they approach this form */
  occluder: Field | null = null;
  /** multiplies every sculpt's cell size */
  coarse = 1;
  /** distance over which occlusion is gathered */
  reach = 0.12;

  get vertices(): number {
    return this.pos.length / 3;
  }
  get triangles(): number {
    return this.idx.length / 3;
  }

  private push(x: number, y: number, z: number, nx: number, ny: number, nz: number, t: number, edge: number, field: Field | null, painter: Painter): void {
    const p = this.paint;
    p.x = x; p.y = y; p.z = z;
    p.nx = nx; p.ny = ny; p.nz = nz;
    p.t = t;
    p.edge = edge;
    p.r = p.g = p.b = 1;
    p.rough = 0.6;
    p.glow = p.extra = 0;
    p.rig[0] = p.rig[1] = p.rig[2] = p.rig[3] = 0;
    let occ = 0;
    if (field) {
      for (let i = 1; i <= 3; i++) {
        const h = (this.reach * i) / 3;
        occ += Math.max(0, h - field(x + nx * h, y + ny * h, z + nz * h)) / h;
      }
    }
    p.ao = Math.max(0.12, 1 - occ * 0.42);
    painter(p);
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(p.r, p.g, p.b);
    this.surf.push(p.ao, p.rough, p.glow, p.extra);
    this.rigs.push(p.rig[0], p.rig[1], p.rig[2], p.rig[3]);
  }

  /** Polygonise the zero surface of `f` with cells of size `cell`. The form must fit inside ±`half` around `centre`. */
  sculpt(f: Field, cell: number, painter: Painter, half = 1.7, centre: V3 = [0, 0, 0]): this {
    cell *= this.coarse;
    // Pass 1: find the blocks that can contain the surface.
    const B = 6;
    const bs = B * cell;
    const nb = Math.ceil((2 * half) / bs);
    const org = [centre[0] - half, centre[1] - half, centre[2] - half];
    const near = bs * 0.87 * 1.35 + cell;
    const centreVal = new Float32Array(nb * nb * nb);
    const lo = [nb, nb, nb];
    const hi = [-1, -1, -1];
    for (let k = 0, o = 0; k < nb; k++) for (let j = 0; j < nb; j++) for (let i = 0; i < nb; i++, o++) {
      const d = f(org[0] + (i + 0.5) * bs, org[1] + (j + 0.5) * bs, org[2] + (k + 0.5) * bs);
      centreVal[o] = d;
      if (Math.abs(d) > near) continue;
      if (i < lo[0]) lo[0] = i;
      if (j < lo[1]) lo[1] = j;
      if (k < lo[2]) lo[2] = k;
      if (i > hi[0]) hi[0] = i;
      if (j > hi[1]) hi[1] = j;
      if (k > hi[2]) hi[2] = k;
    }
    if (hi[0] < 0) return this;
    // Pass 2: sample the corners of those blocks only.
    const o3 = [org[0] + lo[0] * bs, org[1] + lo[1] * bs, org[2] + lo[2] * bs];
    const nx = (hi[0] - lo[0] + 1) * B + 1, ny = (hi[1] - lo[1] + 1) * B + 1, nz = (hi[2] - lo[2] + 1) * B + 1;
    const nxy = nx * ny;
    const g = new Float32Array(nxy * nz).fill(NaN);
    const active: V3[] = [];
    for (let k = lo[2]; k <= hi[2]; k++) for (let j = lo[1]; j <= hi[1]; j++) for (let i = lo[0]; i <= hi[0]; i++) {
      if (Math.abs(centreVal[i + nb * (j + nb * k)]) > near) continue;
      const bi = (i - lo[0]) * B, bj = (j - lo[1]) * B, bk = (k - lo[2]) * B;
      active.push([bi, bj, bk]);
      for (let c = bk; c <= bk + B; c++) for (let b = bj; b <= bj + B; b++) for (let a = bi; a <= bi + B; a++) {
        const q = a + nx * b + nxy * c;
        if (g[q] !== g[q]) g[q] = f(o3[0] + a * cell, o3[1] + b * cell, o3[2] + c * cell);
      }
    }
    // One vertex per cell the surface passes through, pulled onto the surface.
    const vert = new Int32Array(nxy * nz).fill(-1);
    const cells: number[] = [];
    const corner = [0, 1, nx, nx + 1, nxy, nxy + 1, nxy + nx, nxy + nx + 1];
    const E = cell * 0.4;
    const v = new Float64Array(8);
    for (const [bi, bj, bk] of active) for (let c = bk; c < bk + B; c++) for (let b = bj; b < bj + B; b++) for (let a = bi; a < bi + B; a++) {
      const q = a + nx * b + nxy * c;
      let mask = 0;
      for (let n = 0; n < 8; n++) {
        v[n] = g[q + corner[n]];
        if (v[n] < 0) mask |= 1 << n;
      }
      if (mask === 0 || mask === 255) continue;
      let sx = 0, sy = 0, sz = 0, cnt = 0;
      for (let n = 0; n < 8; n++) for (let ax = 1; ax < 8; ax <<= 1) {
        if (n & ax) continue;
        const m = n | ax;
        if (v[n] < 0 === v[m] < 0) continue;
        const t = v[n] / (v[n] - v[m]);
        sx += (n & 1) + (ax === 1 ? t : 0);
        sy += ((n >> 1) & 1) + (ax === 2 ? t : 0);
        sz += ((n >> 2) & 1) + (ax === 4 ? t : 0);
        cnt++;
      }
      let x = o3[0] + (a + sx / cnt) * cell, y = o3[1] + (b + sy / cnt) * cell, z = o3[2] + (c + sz / cnt) * cell;
      let gx = 0, gy = 1, gz = 0, edge = 0;
      for (let it = 0; it < 3; it++) {
        const xp = f(x + E, y, z), xm = f(x - E, y, z), yp = f(x, y + E, z), ym = f(x, y - E, z), zp = f(x, y, z + E), zm = f(x, y, z - E);
        gx = xp - xm;
        gy = yp - ym;
        gz = zp - zm;
        const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
        gx /= len;
        gy /= len;
        gz /= len;
        const d = f(x, y, z);
        if (it === 2) {
          edge = ((xp + xm + yp + ym + zp + zm - 6 * d) / (E * E)) * 0.016;
          break;
        }
        const s = Math.max(-cell * 0.6, Math.min(cell * 0.6, (d * 2 * E) / Math.max(len, E)));
        x -= gx * s;
        y -= gy * s;
        z -= gz * s;
      }
      vert[q] = this.vertices;
      cells.push(a, b, c);
      this.push(x, y, z, gx, gy, gz, 0, edge, f, painter);
    }
    // A quad across every grid edge the surface crosses.
    const step = [1, nx, nxy];
    for (let n = 0; n < cells.length; n += 3) {
      const at = [cells[n], cells[n + 1], cells[n + 2]];
      const q = at[0] + nx * at[1] + nxy * at[2];
      const inside = g[q] < 0;
      for (let ax = 0; ax < 3; ax++) {
        const u = (ax + 1) % 3, w = (ax + 2) % 3;
        if (g[q + step[ax]] < 0 === inside || !at[u] || !at[w]) continue;
        const v0 = vert[q], v1 = vert[q - step[u]], v2 = vert[q - step[u] - step[w]], v3 = vert[q - step[w]];
        if (v1 < 0 || v2 < 0 || v3 < 0) continue;
        this.quad(v0, v1, v2, v3, !inside);
      }
    }
    return this;
  }

  /** Split along the shorter diagonal. */
  private quad(a: number, b: number, c: number, d: number, flip: boolean): void {
    const P = this.pos;
    const d2 = (i: number, j: number) => (P[i * 3] - P[j * 3]) ** 2 + (P[i * 3 + 1] - P[j * 3 + 1]) ** 2 + (P[i * 3 + 2] - P[j * 3 + 2]) ** 2;
    if (flip) [b, d] = [d, b];
    if (d2(a, c) <= d2(b, d)) this.idx.push(a, b, c, a, c, d);
    else this.idx.push(a, b, d, b, c, d);
  }

  /**
   * Sweep a round section along a smooth curve through `pts`. `seg` sides,
   * `sub` rings per span. `flat` squashes the section along `flatDir`.
   */
  tube(pts: TubePoint[], seg: number, sub: number, painter: Painter, opts: { straight?: boolean; capStart?: boolean; flat?: number; flatDir?: V3 } = {}): this {
    const n = pts.length;
    const rings = (n - 1) * sub + 1;
    const P: V3[] = [];
    const Rr: number[] = [];
    const cr = (a: number, b: number, c: number, d: number, t: number) =>
      opts.straight ? b + (c - b) * t : b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    for (let i = 0; i < rings; i++) {
      const s = Math.min(n - 2, Math.floor(i / sub));
      const t = i / sub - s;
      const p0 = pts[Math.max(0, s - 1)], p1 = pts[s], p2 = pts[s + 1], p3 = pts[Math.min(n - 1, s + 2)];
      P.push([cr(p0.p[0], p1.p[0], p2.p[0], p3.p[0], t), cr(p0.p[1], p1.p[1], p2.p[1], p3.p[1], t), cr(p0.p[2], p1.p[2], p2.p[2], p3.p[2], t)]);
      Rr.push(Math.max(0.0015, cr(p0.r, p1.r, p2.r, p3.r, t)));
    }
    const len: number[] = [0];
    for (let i = 1; i < rings; i++) len.push(len[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]));
    const total = len[rings - 1] || 1;
    const T = new THREE.Vector3(), U = new THREE.Vector3(), W = new THREE.Vector3(), N = new THREE.Vector3();
    const flat = opts.flat ?? 1;
    const base = this.vertices;
    for (let i = 0; i < rings; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(rings - 1, i + 1)];
      T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const span = T.length() || 1;
      T.divideScalar(span);
      if (opts.flatDir) U.set(...opts.flatDir);
      else if (i === 0) U.set(0.13, Math.abs(T.y) > 0.9 ? 0 : 1, Math.abs(T.y) > 0.9 ? 1 : 0.07);
      U.addScaledVector(T, -U.dot(T)).normalize();
      W.crossVectors(T, U);
      const slope = Math.max(-1.5, Math.min(1.5, (Rr[Math.min(rings - 1, i + 1)] - Rr[Math.max(0, i - 1)]) / span));
      for (let j = 0; j < seg; j++) {
        const th = (j / seg) * Math.PI * 2;
        const c = Math.cos(th), s = Math.sin(th);
        N.copy(U).multiplyScalar(c / flat).addScaledVector(W, s).normalize().addScaledVector(T, -slope).normalize();
        const r = Rr[i];
        this.push(
          P[i][0] + r * (U.x * c * flat + W.x * s), P[i][1] + r * (U.y * c * flat + W.y * s), P[i][2] + r * (U.z * c * flat + W.z * s),
          N.x, N.y, N.z, len[i] / total, 0, this.occluder, painter,
        );
      }
    }
    for (let i = 0; i + 1 < rings; i++) for (let j = 0; j < seg; j++) {
      const a = base + i * seg + j, b = base + i * seg + ((j + 1) % seg);
      this.idx.push(a, b, a + seg, b, b + seg, a + seg);
    }
    const cap = (i: number, dir: number) => {
      const a = P[i], b = P[i - dir];
      T.set(a[0] - b[0], a[1] - b[1], a[2] - b[2]).normalize();
      // Separate rim vertices keep a flat end flat.
      const rim = this.vertices;
      for (let j = 0; j < seg; j++) {
        const o = (base + i * seg + j) * 3;
        this.push(this.pos[o], this.pos[o + 1], this.pos[o + 2], T.x, T.y, T.z, i ? 1 : 0, 0, this.occluder, painter);
      }
      for (let j = 1; j + 1 < seg; j++) {
        if (dir > 0) this.idx.push(rim, rim + j, rim + j + 1);
        else this.idx.push(rim, rim + j + 1, rim + j);
      }
    };
    if (Rr[rings - 1] > 0.004) cap(rings - 1, 1);
    if (opts.capStart) cap(0, -1);
    return this;
  }

  /** Smooth ellipsoid. */
  orb(c: V3, r: V3, seg: number, painter: Painter): this {
    const rows = Math.max(3, Math.round(seg * 0.6));
    const base = this.vertices;
    for (let i = 0; i <= rows; i++) {
      const v = (i / rows) * Math.PI;
      const y = Math.cos(v), s = Math.sin(v);
      for (let j = 0; j < seg; j++) {
        const u = (j / seg) * Math.PI * 2;
        const x = s * Math.cos(u), z = s * Math.sin(u);
        const l = Math.hypot(x / r[0], y / r[1], z / r[2]);
        this.push(c[0] + x * r[0], c[1] + y * r[1], c[2] + z * r[2], x / r[0] / l, y / r[1] / l, z / r[2] / l, i / rows, 0, this.occluder, painter);
      }
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < seg; j++) {
      const a = base + i * seg + j, b = base + i * seg + ((j + 1) % seg);
      if (i > 0) this.idx.push(a, b, a + seg);
      if (i < rows - 1) this.idx.push(b, b + seg, a + seg);
    }
    return this;
  }

  /** Append everything in `src`, optionally mirrored in x and with an edited rig. */
  add(src: MeshBuilder, mirrored = false, rig?: (r: [number, number, number, number]) => void): this {
    const base = this.vertices;
    const s = mirrored ? -1 : 1;
    for (let i = 0; i < src.pos.length; i += 3) {
      this.pos.push(src.pos[i] * s, src.pos[i + 1], src.pos[i + 2]);
      this.nor.push(src.nor[i] * s, src.nor[i + 1], src.nor[i + 2]);
      this.col.push(src.col[i], src.col[i + 1], src.col[i + 2]);
    }
    for (const v of src.surf) this.surf.push(v);
    for (let i = 0; i < src.rigs.length; i += 4) {
      const r: [number, number, number, number] = [src.rigs[i], src.rigs[i + 1], src.rigs[i + 2], src.rigs[i + 3]];
      rig?.(r);
      this.rigs.push(...r);
    }
    for (let i = 0; i < src.idx.length; i += 3) {
      this.idx.push(base + src.idx[i], base + src.idx[i + (mirrored ? 2 : 1)], base + src.idx[i + (mirrored ? 1 : 2)]);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(this.surf, 4));
    g.setAttribute('aRig', new THREE.Float32BufferAttribute(this.rigs, 4));
    g.setIndex(this.idx);
    return g;
  }
}
