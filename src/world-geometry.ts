import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { R } from './config';
import { anyTangent, surfaceHeight, surfaceRadius } from './sphere';
import { noise } from './terrain';

/**
 * Shapes of the rock. Pure geometry, no GL, so all of it can be tested.
 * Besides position, normal and colour, meshes that use the rock material carry
 * `aMat`: x = how much bare rock shows through the dust, y = how open the spot
 * is to the sky (1 = fully, 0 = buried).
 */

const smooth = THREE.MathUtils.smoothstep;
const AXES: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
  [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)],
  [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)],
  [new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)],
  [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)],
  [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
  [new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1)],
];

/** A unit sphere made of a cube's six grids, `seg` cells to an edge, without duplicate vertices along the seams. */
export function cubeSphere(seg: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  const shared = new Map<string, number>();
  const v = new THREE.Vector3();
  const grid = new Uint32Array((seg + 1) * (seg + 1));
  for (const [right, up, out] of AXES) {
    for (let j = 0; j <= seg; j++) {
      for (let i = 0; i <= seg; i++) {
        // The tangent spreads the cells evenly over the sphere.
        const x = Math.tan(((i / seg) * 2 - 1) * (Math.PI / 4)), y = Math.tan(((j / seg) * 2 - 1) * (Math.PI / 4));
        v.copy(out).addScaledVector(right, x).addScaledVector(up, y).normalize();
        const edge = i === 0 || j === 0 || i === seg || j === seg;
        const key = edge ? `${Math.round(v.x * 1e5)},${Math.round(v.y * 1e5)},${Math.round(v.z * 1e5)}` : '';
        let at = edge ? shared.get(key) : undefined;
        if (at === undefined) {
          at = pos.length / 3;
          pos.push(v.x, v.y, v.z);
          if (edge) shared.set(key, at);
        }
        grid[j * (seg + 1) + i] = at;
      }
    }
    for (let j = 0; j < seg; j++) {
      for (let i = 0; i < seg; i++) {
        const a = grid[j * (seg + 1) + i], b = grid[j * (seg + 1) + i + 1];
        const c = grid[(j + 1) * (seg + 1) + i], d = grid[(j + 1) * (seg + 1) + i + 1];
        // Alternate the diagonal, so that no direction shows in the shading.
        if ((i + j) & 1) index.push(a, b, d, a, d, c);
        else index.push(a, b, c, b, d, c);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  return geo;
}

/** Roughness of the ground too small for the height field. It only ever goes inward: feet and pickups stand on the field itself. */
export const RELIEF = 0.07;

const _t = new THREE.Vector3();
const _u = new THREE.Vector3();
const _s = new THREE.Vector3();

/** How open the ground at `n` is to the sky, 0..1, from the height of the horizon in eight directions. */
export function openness(n: THREE.Vector3): number {
  anyTangent(n, _t);
  _u.crossVectors(n, _t);
  const h = surfaceHeight(n);
  let hidden = 0;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    let top = 0;
    for (const d of [0.7, 1.8, 4]) {
      _s.copy(n).addScaledVector(_t, (c * d) / R).addScaledVector(_u, (s * d) / R);
      top = Math.max(top, (surfaceHeight(_s) - h) / d - d / (2 * R));
    }
    hidden += top / Math.sqrt(1 + top * top);
  }
  return Math.max(0, 1 - (hidden / 8) * 1.9);
}

export interface GroundPaint {
  /** linear albedo at `n`; returns how much bare rock shows, 0..1 */
  color(n: THREE.Vector3, height: number, steep: number, open: number, out: THREE.Color): number;
  glow(n: THREE.Vector3, out: THREE.Color): void;
  crack(n: THREE.Vector3, out: THREE.Color): void;
  /** extra openness factor, for contact shade round obstacles */
  shade(n: THREE.Vector3): number;
}

export function terrainGeometry(seg: number, paint: GroundPaint): THREE.BufferGeometry {
  const geo = cubeSphere(seg);
  const pos = geo.getAttribute('position');
  const count = pos.count;
  const normals = new Float32Array(count * 3), colors = new Float32Array(count * 3);
  const glows = new Float32Array(count * 3), cracks = new Float32Array(count * 3), mats = new Float32Array(count * 2);
  const n = new THREE.Vector3(), nrm = new THREE.Vector3(), t = new THREE.Vector3(), u = new THREE.Vector3(), q = new THREE.Vector3();
  const c = new THREE.Color();
  // Wider than a cell of the height table, whose bilinear creases would otherwise show in the shading.
  const E = 0.36 / R;
  const at = (dx: number, dy: number) => surfaceHeight(q.copy(n).addScaledVector(t, dx).addScaledVector(u, dy));
  for (let i = 0; i < count; i++) {
    n.fromBufferAttribute(pos, i);
    const h = surfaceHeight(n);
    anyTangent(n, t);
    u.crossVectors(n, t);
    const k = 1 / (2 * E * (R + h));
    nrm.copy(n).addScaledVector(t, (at(-E, 0) - at(E, 0)) * k).addScaledVector(u, (at(0, -E) - at(0, E)) * k).normalize();
    nrm.toArray(normals, i * 3);
    const open = openness(n);
    mats[i * 2] = paint.color(n, h, 1 - nrm.dot(n), open, c);
    mats[i * 2 + 1] = open * paint.shade(n);
    c.toArray(colors, i * 3);
    paint.glow(n, c);
    c.toArray(glows, i * 3);
    paint.crack(n, c);
    c.toArray(cracks, i * 3);
    const r = R + h - RELIEF * noise(n.x * 26 + 40, n.y * 26 + 40, n.z * 26 + 40);
    pos.setXYZ(i, n.x * r, n.y * r, n.z * r);
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glows, 3));
  geo.setAttribute('aCrack', new THREE.BufferAttribute(cracks, 3));
  geo.setAttribute('aMat', new THREE.BufferAttribute(mats, 2));
  return geo;
}

/** A coarse copy of the ground, slightly sunken, that only casts shadows. */
export function shadowProxy(seg: number): THREE.BufferGeometry {
  const geo = cubeSphere(seg);
  const pos = geo.getAttribute('position');
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(pos, i);
    n.multiplyScalar(surfaceRadius(n) - 0.14).toArray(pos.array, i * 3);
  }
  return geo;
}

/** A broken stone about one unit in radius: flat fracture faces with worn edges, roughened by noise. */
export function stoneGeometry(seg: number, rnd: () => number, cuts = 11): THREE.BufferGeometry {
  const geo = cubeSphere(seg);
  const pos = geo.getAttribute('position');
  const planes: { n: THREE.Vector3; d: number }[] = [];
  for (let i = 0; i < cuts; i++) {
    // Spread by the golden angle, then jittered, so that no side is left round.
    const y = 1 - (2 * (i + 0.5)) / cuts, r = Math.sqrt(1 - y * y), a = i * 2.39996 + rnd() * 0.9;
    planes.push({ n: new THREE.Vector3(r * Math.cos(a), y + (rnd() - 0.5) * 0.4, r * Math.sin(a)).normalize(), d: 0.7 + rnd() * 0.24 });
  }
  const o = rnd() * 50;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let sum = Math.exp(-14);
    for (const p of planes) {
      const c = v.dot(p.n);
      if (c > 0.05) sum += Math.exp((-14 * p.d) / c);
    }
    let r = -Math.log(sum) / 14;
    const big = noise(v.x * 2.4 + o, v.y * 2.4 + o, v.z * 2.4 + o) - 0.5;
    const mid = 1 - 2 * Math.abs(noise(v.x * 6 + o, v.y * 6 + o, v.z * 6 + o) - 0.5);
    const fine = noise(v.x * 15 + o, v.y * 15 + o, v.z * 15 + o) - 0.5;
    r = r * 1.12 + big * 0.16 - (1 - mid) * 0.07 + fine * 0.035;
    pos.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

/** One weathered stone spike of base radius `w`, standing on y = 0. */
export function spikeGeometry(w: number, tall: number, cols: number, rows: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    // Hard layers stand proud of soft ones.
    const layer = noise(seed, t * tall * 2.3 + seed, 3.5);
    const ledge = (smooth(layer, 0.42, 0.5) - 0.5) * 0.12;
    const taper = (1 - t) ** 0.8 * 0.86 + 0.14 * (1 - t ** 6);
    for (let i = 0; i < cols; i++) {
      const a = (i / cols) * Math.PI * 2, x = Math.cos(a), z = Math.sin(a);
      const y = t * tall;
      const flute = Math.abs(noise(x * 1.5 + seed, y * 0.35 + 9, z * 1.5 + seed) - 0.5);
      const chip = noise(x * 3.4 + seed, y * 1.7 + 30, z * 3.4 + seed) - 0.5;
      const r = w * taper * (0.86 + ledge + flute * 0.75 + chip * 0.3);
      const bend = Math.sin(t * 2 + seed) * 0.1 * tall * t * t;
      pos.push(x * r + bend, y + chip * 0.12 * (1 - t), z * r + bend * 0.6);
    }
  }
  const tip = pos.length / 3;
  const top = rows * cols;
  pos.push(pos[top * 3], tall * 1.02, pos[top * 3 + 2]);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * cols + i, b = j * cols + ((i + 1) % cols);
      index.push(a, a + cols, b, b, a + cols, b + cols);
    }
  }
  for (let i = 0; i < cols; i++) index.push(top + i, tip, top + ((i + 1) % cols));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** A huddle of leaning spikes standing within `r` metres of the origin. */
export function spireGeometry(r: number, rnd: () => number, detail: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  for (let i = 0; i < 7; i++) {
    const tall = i === 0 ? 5.6 : 1.6 + rnd() * 2.8;
    const w = r * (i === 0 ? 0.6 : 0.34 + rnd() * 0.16);
    const a = (i / 6) * Math.PI * 2 + rnd() * 0.5;
    const d = i === 0 ? 0 : r - w;
    // Lean outward, more for the outer ones.
    const lean = i ? 0.2 : 0.08;
    m.makeRotationFromEuler(new THREE.Euler(Math.sin(a) * lean, rnd() * 6, -Math.cos(a) * lean));
    m.setPosition(Math.cos(a) * d, 0, Math.sin(a) * d);
    parts.push(spikeGeometry(w, tall, 10 + detail * 7, 10 + detail * 16, rnd() * 40).applyMatrix4(m));
  }
  return mergeGeometries(parts)!;
}

/** Give a shape already placed on the rock the attributes of the rock material. */
export function dressStone(geo: THREE.BufferGeometry, tint: THREE.Color): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3), mats = new Float32Array(pos.count * 2), none = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const above = v.length() - surfaceRadius(v);
    const k = 0.85 + 0.35 * noise(v.x * 0.9 + 70, v.y * 0.9 + 70, v.z * 0.9 + 70);
    colors[i * 3] = tint.r * k;
    colors[i * 3 + 1] = tint.g * k;
    colors[i * 3 + 2] = tint.b * k;
    mats[i * 2] = 0.95;
    // Darkest where the stone meets the ground.
    mats[i * 2 + 1] = 0.35 + 0.65 * smooth(above, -0.05, 0.9);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aMat', new THREE.BufferAttribute(mats, 2));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(none, 3));
  geo.setAttribute('aCrack', new THREE.BufferAttribute(none, 3));
  return geo;
}

/** A six-sided crystal, one unit tall and 0.2 in radius, with an off-centre point; flat faces, y = 0 at the ground. */
export function crystalGeometry(): THREE.BufferGeometry {
  const ring = (y: number, r: number, turn: number, dx = 0) =>
    Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2 + turn, k = i % 2 ? 0.82 : 1.05;
      return new THREE.Vector3(Math.cos(a) * r * k + dx, y, Math.sin(a) * r * k);
    });
  const rows = [ring(-0.12, 0.15, 0), ring(0.3, 0.2, 0.05), ring(0.66, 0.165, 0.1, 0.01)];
  const tip = new THREE.Vector3(0.05, 1, -0.03);
  const pos: number[] = [];
  const tri = (...p: THREE.Vector3[]) => p.forEach((v) => pos.push(v.x, v.y, v.z));
  for (let i = 0; i < 6; i++) {
    const k = (i + 1) % 6;
    for (let j = 0; j < 2; j++) {
      tri(rows[j][i], rows[j + 1][i], rows[j][k]);
      tri(rows[j][k], rows[j + 1][i], rows[j + 1][k]);
    }
    tri(rows[2][i], tip, rows[2][k]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
