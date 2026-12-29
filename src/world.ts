import * as THREE from 'three';
import { R } from './config';
import { advance, anyTangent, randomUnit, rotateTangent, surfaceMatrix } from './sphere';

/** Where a run starts: standing on +Y, facing -Z. */
export const START_P = new THREE.Vector3(0, 1, 0);
export const START_F = new THREE.Vector3(0, 0, -1);

export interface Boulder {
  n: THREE.Vector3;
  /** collision radius in metres */
  r: number;
}

/** Small seeded generator, so the rock has the same landmarks every run. */
function mulberry(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededUnit(rnd: () => number, out: THREE.Vector3): THREE.Vector3 {
  const u = rnd() * 2 - 1;
  const t = rnd() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

const hash = (x: number, y: number, z: number): number => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const fade = (t: number) => t * t * (3 - 2 * t);

/** Trilinear value noise, 0..1. */
function noise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const a = i & 1, b = (i >> 1) & 1, c = i >> 2;
    sum += hash(xi + a, yi + b, zi + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
  }
  return sum;
}

function buildRock(rnd: () => number): THREE.Mesh {
  const geo = new THREE.IcosahedronGeometry(R, 24);
  const pos = geo.getAttribute('position');
  const craters = Array.from({ length: 13 }, () => ({ n: seededUnit(rnd, new THREE.Vector3()), r: 0.07 + rnd() * 0.17 }));
  const v = new THREE.Vector3();
  const mid = new THREE.Vector3();

  const colors = new Float32Array(pos.count * 3);
  const grey = new THREE.Color(0x8b8680);
  const brown = new THREE.Color(0x6f5340);
  const rust = new THREE.Color(0x8c5a3c);
  const c = new THREE.Color();
  // Colour is chosen per triangle, so facets stay crisp; the geometry is non-indexed.
  for (let i = 0; i < pos.count; i += 3) {
    mid.set(0, 0, 0);
    for (let k = 0; k < 3; k++) mid.add(v.fromBufferAttribute(pos, i + k));
    mid.normalize();
    const big = noise(mid.x * 3 + 9, mid.y * 3 + 9, mid.z * 3 + 9);
    const fine = noise(mid.x * 11 + 40, mid.y * 11 + 40, mid.z * 11 + 40);
    c.copy(grey).lerp(brown, THREE.MathUtils.smoothstep(big, 0.3, 0.7));
    if (big > 0.62) c.lerp(rust, (big - 0.62) * 1.6);
    let shade = 0.6 + fine * 0.5 + (rnd() - 0.5) * 0.16;
    for (const cr of craters) {
      const d = Math.acos(Math.min(1, mid.dot(cr.n))) / cr.r;
      if (d < 0.85) shade *= 0.55;
      else if (d < 1.05) shade *= 1.35;
      else if (d < 1.3) shade *= 0.85;
    }
    c.multiplyScalar(shade);
    for (let k = 0; k < 3; k++) c.toArray(colors, (i + k) * 3);
  }
  // Displacement is inward only: gameplay treats the rock as a perfect sphere of radius R.
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const dip = 0.11 * noise(v.x * 9 + 20, v.y * 9 + 20, v.z * 9 + 20);
    v.multiplyScalar(R - dip);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95 }));
  mesh.receiveShadow = true;
  return mesh;
}

function buildSky(world: THREE.Group, sunDir: THREE.Vector3, rnd: () => number): void {
  const N = 2600;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const band = new THREE.Vector3(0.4, 0.75, 0.5).normalize();
  for (let i = 0; i < N; i++) {
    seededUnit(rnd, v);
    // Half the stars are squeezed toward a great circle, giving a faint galactic band.
    if (i % 2) v.addScaledVector(band, -v.dot(band) * 0.85).normalize();
    v.multiplyScalar(400).toArray(pos, i * 3);
    const b = 0.25 + Math.pow(rnd(), 5) * 1.3;
    c.setHSL(rnd() < 0.5 ? 0.6 : 0.09, 0.5 * rnd(), 0.8).multiplyScalar(b);
    c.toArray(col, i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  world.add(new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.8, sizeAttenuation: false, vertexColors: true, depthWrite: false })));

  // Banded gas giant
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  for (let y = 0; y < 128; y++) {
    const t = noise(y * 0.13, 3.5, 7.5) * 0.7 + noise(y * 0.5, 9.5, 1.5) * 0.3;
    c.set(0x5a3a78).lerp(new THREE.Color(0xd99a6a), t);
    g.fillStyle = `#${c.getHexString()}`;
    g.fillRect(0, y, 4, 1);
  }
  const bands = new THREE.CanvasTexture(cv);
  bands.colorSpace = THREE.SRGBColorSpace;
  const giant = new THREE.Group();
  giant.position.set(0.42, -0.02, -1).normalize().multiplyScalar(300);
  giant.rotation.set(0.45, 0.2, 0.35);
  // Emissive keeps the night side from vanishing completely.
  giant.add(new THREE.Mesh(
    new THREE.SphereGeometry(48, 40, 24),
    new THREE.MeshStandardMaterial({ map: bands, roughness: 1, emissive: 0xffffff, emissiveMap: bands, emissiveIntensity: 0.12 }),
  ));
  const ringGeo = new THREE.RingGeometry(62, 104, 96, 8);
  const rp = ringGeo.getAttribute('position');
  const rc = new Float32Array(rp.count * 3);
  for (let i = 0; i < rp.count; i++) {
    const d = (Math.hypot(rp.getX(i), rp.getY(i)) - 62) / 42;
    const k = (d > 0.45 && d < 0.6 ? 0.08 : 0.42) * (1 - d * 0.6);
    c.set(0xd8b8a0).multiplyScalar(k).toArray(rc, i * 3);
  }
  ringGeo.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  const ring = new THREE.Mesh(
    ringGeo.rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  giant.add(ring);
  world.add(giant);

  const moon = new THREE.Mesh(new THREE.IcosahedronGeometry(11, 3), new THREE.MeshStandardMaterial({ color: 0x9aa4b8, flatShading: true, emissive: 0x101420 }));
  moon.position.set(-0.75, -0.25, 0.7).normalize().multiplyScalar(280);
  world.add(moon);

  const sun = new THREE.Mesh(new THREE.SphereGeometry(7, 20, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.4, 2.1) }));
  sun.position.copy(sunDir).multiplyScalar(350);
  world.add(sun);
}

function buildCrystals(world: THREE.Group, boulders: Boulder[], rnd: () => number): void {
  const COUNT = 9;
  const PER = 5;
  const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(0.2, 1, 5).translate(0, 0.4, 0), new THREE.MeshBasicMaterial(), COUNT * PER);
  cones.frustumCulled = false;
  // A soft additive pool of light under each cluster stands in for a real light source.
  // It is a shallow dome, so that it hugs the curve of the rock.
  const poolGeo = new THREE.SphereGeometry(R, 28, 6, 0, Math.PI * 2, 0, 2.4 / R).translate(0, -R, 0);
  const pp = poolGeo.getAttribute('position');
  const pc = new Float32Array(pp.count * 3);
  for (let i = 0; i < pp.count; i++) pc.fill(Math.max(0, 1 - Math.hypot(pp.getX(i), pp.getZ(i)) / 2.38) ** 2, i * 3, i * 3 + 3);
  poolGeo.setAttribute('color', new THREE.BufferAttribute(pc, 3));
  const pools = new THREE.InstancedMesh(
    poolGeo,
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    COUNT,
  );
  pools.frustumCulled = false;
  const n = new THREE.Vector3();
  const m = new THREE.Vector3();
  const t = new THREE.Vector3();
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const s = new THREE.Vector3();
  const color = new THREE.Color();
  for (let i = 0; i < COUNT; i++) {
    do seededUnit(rnd, n);
    while (n.angleTo(START_P) * R < 4 || boulders.some((b) => b.n.angleTo(n) * R < b.r + 0.8));
    color.set(i % 2 ? 0x7a1cff : 0x08a8e0);
    surfaceMatrix(mat, n, anyTangent(n, t), 0.04);
    pools.setMatrixAt(i, mat);
    pools.setColorAt(i, color.clone().multiplyScalar(0.5));
    for (let k = 0; k < PER; k++) {
      anyTangent(n, t);
      rotateTangent(t, n, (k / PER) * Math.PI * 2 + rnd());
      m.copy(n);
      const lean = t.clone();
      advance(m, t, k ? 0.18 + rnd() * 0.28 : 0);
      q.setFromUnitVectors(up, lean.multiplyScalar(k ? 0.25 + rnd() * 0.4 : 0.05).add(m).normalize());
      mat.compose(m.multiplyScalar(R - 0.1), q, s.set(0.8 + rnd() * 0.5, k ? 0.5 + rnd() * 0.8 : 1.6, 0.8 + rnd() * 0.5));
      cones.setMatrixAt(i * PER + k, mat);
      cones.setColorAt(i * PER + k, color.clone().multiplyScalar(0.7 + rnd() * 0.7));
    }
  }
  world.add(cones, pools);
}

/** Fills the `world` group with the rock, boulders, crystals, sky and sun; returns the boulders for collision. */
export function buildWorld(world: THREE.Group): Boulder[] {
  const rnd = mulberry(1998);
  world.add(buildRock(rnd));

  const boulders: Boulder[] = [];
  const mat = new THREE.MeshStandardMaterial({ color: 0x7a7068, flatShading: true, roughness: 0.9 });
  const n = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  while (boulders.length < 9) {
    seededUnit(rnd, n);
    const r = 1 + rnd();
    if (n.angleTo(START_P) * R < 6 + r) continue;
    // Leave gaps wide enough for a brute to squeeze through.
    if (boulders.some((b) => b.n.angleTo(n) * R < b.r + r + 3)) continue;
    boulders.push({ n: n.clone(), r });
    const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(r * 1.08), mat);
    mesh.matrixAutoUpdate = false;
    rotateTangent(anyTangent(n, fwd), n, rnd() * 6);
    surfaceMatrix(mesh.matrix, n, fwd, r * 0.4);
    mesh.castShadow = mesh.receiveShadow = true;
    world.add(mesh);
  }

  const sunDir = new THREE.Vector3(-0.55, 0.35, 0.75).normalize();
  const sun = new THREE.DirectionalLight(0x8fb0ff, 0.55);
  sun.position.copy(sunDir).multiplyScalar(50);
  world.add(sun, sun.target);
  buildSky(world, sunDir, rnd);
  buildCrystals(world, boulders, rnd);
  return boulders;
}

/** Push `n` out of any boulder; returns the boulder touched, if any. */
export function pushOut(boulders: Boulder[], n: THREE.Vector3, radius: number): Boulder | null {
  let hit: Boulder | null = null;
  for (const b of boulders) {
    const a = (b.r + radius) / R;
    const c = b.n.dot(n);
    if (c <= Math.cos(a)) continue;
    _t.copy(n).addScaledVector(b.n, -c);
    if (_t.lengthSq() < 1e-8) anyTangent(b.n, _t);
    else _t.normalize();
    n.copy(b.n).multiplyScalar(Math.cos(a)).addScaledVector(_t, Math.sin(a));
    hit = b;
  }
  return hit;
}
const _t = new THREE.Vector3();

export function insideBoulder(boulders: Boulder[], n: THREE.Vector3, radius: number): boolean {
  for (const b of boulders) if (b.n.dot(n) > Math.cos((b.r + radius) / R)) return true;
  return false;
}

/** Random point whose arc distance from `from` is within [min, max] radians, clear of boulders. */
export function randomAround(boulders: Boulder[], from: THREE.Vector3, min: number, max: number, radius: number, out: THREE.Vector3): THREE.Vector3 {
  const lo = Math.cos(max), hi = Math.cos(min);
  for (let i = 0; i < 200; i++) {
    randomUnit(out);
    const d = out.dot(from);
    if (d >= lo && d <= hi && !insideBoulder(boulders, out, radius)) break;
  }
  return out;
}
