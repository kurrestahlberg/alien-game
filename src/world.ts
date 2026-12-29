import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { R } from './config';
import { advance, anyTangent, randomUnit, rotateTangent, surfaceHeight, surfaceMatrix, surfaceNormal, surfaceRadius } from './sphere';
import { CRATERS, noise, type Crater } from './terrain';

/** Where a run starts: standing on +Y, facing -Z. */
export const START_P = new THREE.Vector3(0, 1, 0);
export const START_F = new THREE.Vector3(0, 0, -1);

/** The two big lights sit on opposite sides, so every part of the rock is lit by one, the other, or their overlap. */
const SUN_DIR = new THREE.Vector3(-0.55, 0.35, 0.75).normalize();
const GIANT_DIR = new THREE.Vector3(0.42, -0.02, -1).normalize();
const SUN_COLOR = 0x9cc4ff;
const SHINE_COLOR = 0xff6a3a;

export interface Boulder {
  n: THREE.Vector3;
  /** collision radius in metres */
  r: number;
  /** how high above the ground it stops shots */
  h: number;
}

interface Cluster {
  n: THREE.Vector3;
  color: THREE.Color;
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

const smooth = THREE.MathUtils.smoothstep;
const FLOOR_GLOW = [new THREE.Color(0x10d8b0), new THREE.Color(0xff2f8a), new THREE.Color(0xffa018)];

/** Pools of light on the ground round the crystals. */
function groundGlow(n: THREE.Vector3, clusters: Cluster[], out: THREE.Color): void {
  out.setRGB(0, 0, 0);
  for (const c of clusters) {
    const d = R * Math.acos(Math.min(1, n.dot(c.n)));
    if (d < 3.4) out.add(_c.copy(c.color).multiplyScalar(0.55 * (1 - d / 3.4) ** 2));
  }
}

/** Where a crater's glowing fissures show, and in what colour; the cracks themselves are drawn by the shader. */
function fissures(n: THREE.Vector3, out: THREE.Color): void {
  out.setRGB(0, 0, 0);
  FLOOR_GLOW.forEach((color, i) => out.add(_c.copy(color).multiplyScalar(1 - smooth(craterDistance(n, CRATERS[i]), 0.35, 0.8))));
}

/** Distance from a crater's centre as a fraction of its rim radius. */
const craterDistance = (n: THREE.Vector3, c: Crater) => (R * Math.acos(Math.min(1, n.x * c.n[0] + n.y * c.n[1] + n.z * c.n[2]))) / c.r;
const _c = new THREE.Color();
const _v = new THREE.Vector3();

const CRACK_GLSL = /* glsl */ `
uniform float uPulse; varying vec3 vGlow; varying vec3 vCrack; varying vec3 vRock;
float crackHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float crackNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(crackHash(i), crackHash(i + vec3(1, 0, 0)), f.x), mix(crackHash(i + vec3(0, 1, 0)), crackHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(crackHash(i + vec3(0, 0, 1)), crackHash(i + vec3(1, 0, 1)), f.x), mix(crackHash(i + vec3(0, 1, 1)), crackHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

function buildRock(clusters: Cluster[], rnd: () => number, pulse: { value: number }): THREE.Mesh {
  const geo = new THREE.IcosahedronGeometry(R, 42);
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const colors = new Float32Array(pos.count * 3);
  const glows = new Float32Array(pos.count * 3);
  const cracks = new Float32Array(pos.count * 3);
  const k3 = new THREE.Color();
  const floor = new THREE.Color(0x4a4858);
  const grey = new THREE.Color(0x8f8a86);
  const brown = new THREE.Color(0x7a5a48);
  const pale = new THREE.Color(0xc2b8a8);
  const c = new THREE.Color();
  const g = new THREE.Color();
  // Colour is chosen per triangle, so facets stay crisp; the geometry is non-indexed.
  for (let i = 0; i < pos.count; i += 3) {
    mid.set(0, 0, 0);
    for (let k = 0; k < 3; k++) mid.add(v.fromBufferAttribute(pos, i + k));
    mid.normalize();
    const h = surfaceHeight(mid);
    const steep = 1 - surfaceNormal(mid, nrm).dot(mid);
    const patch = noise(mid.x * 4 + 9, mid.y * 4 + 9, mid.z * 4 + 9);
    const fine = noise(mid.x * 14 + 40, mid.y * 14 + 40, mid.z * 14 + 40);
    c.copy(grey).lerp(brown, smooth(patch, 0.35, 0.65));
    c.lerp(floor, smooth(-h, 0.3, 1.6) * 0.8);
    c.lerp(pale, smooth(h, 0.7, 2.1) * 0.6);
    // Strata: bands of rock laid bare on the slopes.
    const band = Math.sin((h + fine * 0.35) * 9);
    const shade = (0.62 + fine * 0.5 + (rnd() - 0.5) * 0.14) * (1 + band * smooth(steep, 0.02, 0.09) * 0.3);
    c.multiplyScalar(shade);
    for (const cr of CRATERS) {
      const q = craterDistance(mid, cr);
      if (q < 0.8) c.multiplyScalar(0.55 + 0.25 * q);
      else if (q < 1.15) c.multiplyScalar(1.3);
    }
    groundGlow(mid, clusters, g);
    for (let k = 0; k < 3; k++) {
      c.toArray(colors, (i + k) * 3);
      g.toArray(glows, (i + k) * 3);
    }
  }
  // The facet jitter only ever goes inward: feet, blood and pickups are placed on the smooth terrain above it.
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    v.multiplyScalar(surfaceRadius(v) - 0.09 * noise(v.x * 12 + 20, v.y * 12 + 20, v.z * 12 + 20));
    fissures(_v.copy(v).normalize(), k3);
    k3.toArray(cracks, i * 3);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glows, 3));
  geo.setAttribute('aCrack', new THREE.BufferAttribute(cracks, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uPulse = pulse;
    sh.vertexShader = `attribute vec3 aGlow; attribute vec3 aCrack; varying vec3 vGlow; varying vec3 vCrack; varying vec3 vRock;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow; vCrack = aCrack; vRock = position;');
    sh.fragmentShader = `${CRACK_GLSL}${sh.fragmentShader}`.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += vGlow * uPulse;
      float crackMask = max(vCrack.r, max(vCrack.g, vCrack.b));
      if (crackMask > 0.01) {
        vec3 q = vRock * 0.85 + 0.35 * vec3(crackNoise(vRock * 2.1), crackNoise(vRock * 2.1 + 9.0), crackNoise(vRock * 2.1 + 21.0));
        float d = abs(crackNoise(q) - 0.5);
        float d2 = abs(crackNoise(q * 2.3 + 40.0) - 0.5);
        float line = 1.0 - smoothstep(0.012, 0.05, d) + 0.5 * (1.0 - smoothstep(0.01, 0.045, d2));
        float seep = 0.10 * (1.0 - smoothstep(0.0, 0.3, d));
        totalEmissiveRadiance += vCrack * (line * 1.15 + seep) * uPulse;
      }`,
    );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Soft coloured clouds along the galactic band, painted once into an equirectangular canvas. */
function nebulaTexture(band: THREE.Vector3): THREE.Texture {
  const W = 512, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(W, H);
  const fbm = (x: number, y: number, z: number) => noise(x, y, z) * 0.55 + noise(x * 2.1, y * 2.1, z * 2.1) * 0.28 + noise(x * 4.3, y * 4.3, z * 4.3) * 0.17;
  for (let j = 0; j < H; j++) {
    const th = ((j + 0.5) / H) * Math.PI;
    for (let i = 0; i < W; i++) {
      const ph = ((i + 0.5) / W) * Math.PI * 2;
      // Matches the uv layout of SphereGeometry.
      const x = -Math.cos(ph) * Math.sin(th), y = Math.cos(th), z = Math.sin(ph) * Math.sin(th);
      const off = Math.abs(x * band.x + y * band.y + z * band.z);
      const cloud = smooth(fbm(x * 2.2 + 20, y * 2.2 + 20, z * 2.2 + 20), 0.36, 0.74);
      const dust = smooth(noise(x * 5 + 50, y * 5 + 50, z * 5 + 50), 0.45, 0.8);
      const hue = smooth(noise(x * 1.4 + 80, y * 1.4 + 80, z * 1.4 + 80), 0.3, 0.7);
      const glow = cloud * (0.3 + 0.9 * Math.exp(-((off / 0.34) ** 2))) * (1 - dust * 0.55);
      const o = (j * W + i) * 4;
      // Teal on one side of the sky, magenta on the other; the noise term hides 8-bit banding.
      const dither = Math.random() * 2;
      img.data[o] = 7 + glow * (44 + 80 * hue) + dither;
      img.data[o + 1] = 9 + glow * (84 - 44 * hue) + dither;
      img.data[o + 2] = 22 + glow * (112 + 14 * hue) + dither;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

function buildSky(world: THREE.Group, rnd: () => number): void {
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const band = new THREE.Vector3(0.4, 0.75, 0.5).normalize();

  const nebula = new THREE.Mesh(new THREE.SphereGeometry(450, 48, 24), new THREE.MeshBasicMaterial({ map: nebulaTexture(band), side: THREE.BackSide, depthWrite: false }));
  // Drawn after the rock and the giant, so that only open sky pays for it.
  nebula.renderOrder = 1;
  world.add(nebula);

  const N = 2600;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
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
  const stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.8, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
  stars.renderOrder = 2;
  world.add(stars);

  // Banded gas giant
  const cv = document.createElement('canvas');
  cv.width = 4;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  for (let y = 0; y < 128; y++) {
    const t = noise(y * 0.13, 3.5, 7.5) * 0.7 + noise(y * 0.5, 9.5, 1.5) * 0.3;
    c.set(0x7a3a70).lerp(_c.set(0xffa468), smooth(t, 0.2, 0.75));
    g.fillStyle = `#${c.getHexString()}`;
    g.fillRect(0, y, 4, 1);
  }
  const bands = new THREE.CanvasTexture(cv);
  bands.colorSpace = THREE.SRGBColorSpace;
  const giant = new THREE.Group();
  giant.position.copy(GIANT_DIR).multiplyScalar(300);
  giant.rotation.set(0.45, 0.2, 0.35);
  // It is what lights the night side, so it visibly glows with the same warm colour.
  giant.add(new THREE.Mesh(
    new THREE.SphereGeometry(48, 40, 24),
    new THREE.MeshStandardMaterial({ map: bands, roughness: 1, emissive: 0xffffff, emissiveMap: bands, emissiveIntensity: 0.3 }),
  ));
  const ringGeo = new THREE.RingGeometry(62, 104, 96, 8);
  const rp = ringGeo.getAttribute('position');
  const rc = new Float32Array(rp.count * 3);
  for (let i = 0; i < rp.count; i++) {
    const d = (Math.hypot(rp.getX(i), rp.getY(i)) - 62) / 42;
    const k = (d > 0.45 && d < 0.6 ? 0.06 : 0.4) * (1 - d * 0.6);
    c.set(0xf0b08a).multiplyScalar(k).toArray(rc, i * 3);
  }
  ringGeo.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  giant.add(new THREE.Mesh(
    ringGeo.rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
  ));
  world.add(giant);

  const moon = new THREE.Mesh(new THREE.IcosahedronGeometry(11, 3), new THREE.MeshStandardMaterial({ color: 0x9aa4b8, flatShading: true, emissive: 0x101420 }));
  moon.position.set(-0.75, -0.25, -0.5).normalize().multiplyScalar(280);
  world.add(moon);

  const sun = new THREE.Mesh(new THREE.SphereGeometry(7, 20, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.3, 2.5, 2.7) }));
  sun.position.copy(SUN_DIR).multiplyScalar(350);
  world.add(sun);
}

/**
 * A thin glowing haze round the rock, so its silhouette stands out against space.
 * Brightness depends on how close the line of sight passes to the centre; the
 * colour turns from the sun's side to the giant's.
 */
function buildHaze(world: THREE.Group): void {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uR: { value: R },
      uSun: { value: SUN_DIR },
      uGiant: { value: GIANT_DIR },
      uCool: { value: new THREE.Color(0x3f8cff) },
      uWarm: { value: new THREE.Color(0xff4a5a) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPos; varying vec3 vCam;
      void main() {
        vPos = position;
        vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uR; uniform vec3 uSun; uniform vec3 uGiant; uniform vec3 uCool; uniform vec3 uWarm;
      varying vec3 vPos; varying vec3 vCam;
      void main() {
        vec3 ray = normalize(vPos - vCam);
        vec3 near = vCam - ray * dot(vCam, ray);
        float x = clamp((length(near) - (uR - 2.0)) / 8.5, 0.0, 1.0);
        float a = pow(1.0 - x, 3.0);
        vec3 dir = normalize(near);
        float sun = smoothstep(-0.5, 0.8, dot(dir, uSun));
        float giant = smoothstep(-0.5, 0.8, dot(dir, uGiant));
        gl_FragColor = vec4((uCool * (0.1 + 0.42 * sun) + uWarm * 0.36 * giant) * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const haze = new THREE.Mesh(new THREE.SphereGeometry(R + 6.7, 48, 32), mat);
  haze.renderOrder = -1;
  world.add(haze);
}

/** Slow glowing motes hanging over the ground, moved entirely in the vertex shader. */
function buildSpores(world: THREE.Group, rnd: () => number, time: { value: number }, scale: { value: number }): void {
  const N = 420;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const seed = new Float32Array(N);
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const tints = [0x30d0ff, 0x9a50ff, 0xff7a40, 0x40ffb0];
  for (let i = 0; i < N; i++) {
    seededUnit(rnd, v);
    v.multiplyScalar(surfaceRadius(v) + 0.5 + rnd() ** 2 * 5).toArray(pos, i * 3);
    c.set(tints[Math.floor(rnd() * tints.length)]).multiplyScalar(0.35 + rnd() * 0.5).toArray(col, i * 3);
    seed[i] = rnd() * 100;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uScale: scale },
    vertexShader: /* glsl */ `
      attribute vec3 aColor; attribute float aSeed;
      uniform float uTime; uniform float uScale; varying vec3 vCol;
      void main() {
        float t = uTime * 0.35 + aSeed;
        vec3 p = position + 0.55 * vec3(sin(t), sin(t * 1.3 + 2.0), cos(t * 0.8 + aSeed));
        vCol = aColor * (0.55 + 0.45 * sin(t * 2.7));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = 0.15 * uScale / max(0.1, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      void main() {
        float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(vCol, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  world.add(pts);
}

function placeClusters(boulders: Boulder[], rnd: () => number): Cluster[] {
  const list: Cluster[] = [];
  const n = new THREE.Vector3();
  const colors = [0x08a8e0, 0x7a1cff, 0x08c890, 0xe0208a];
  while (list.length < 13) {
    seededUnit(rnd, n);
    if (n.angleTo(START_P) * R < 4 || boulders.some((b) => b.n.angleTo(n) * R < b.r + 0.8)) continue;
    // Spread out, so that some light is in view from everywhere.
    if (list.some((c) => c.n.angleTo(n) * R < 8)) continue;
    list.push({ n: n.clone(), color: new THREE.Color(colors[list.length % colors.length]) });
  }
  return list;
}

function buildCrystals(world: THREE.Group, clusters: Cluster[], rnd: () => number): void {
  const PER = 5;
  const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(0.2, 1, 5).translate(0, 0.4, 0), new THREE.MeshBasicMaterial(), clusters.length * PER);
  cones.frustumCulled = false;
  const m = new THREE.Vector3();
  const t = new THREE.Vector3();
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const s = new THREE.Vector3();
  clusters.forEach(({ n, color }, i) => {
    for (let k = 0; k < PER; k++) {
      anyTangent(n, t);
      rotateTangent(t, n, (k / PER) * Math.PI * 2 + rnd());
      m.copy(n);
      const lean = t.clone();
      advance(m, t, k ? 0.18 + rnd() * 0.28 : 0);
      q.setFromUnitVectors(up, lean.multiplyScalar(k ? 0.25 + rnd() * 0.4 : 0.05).add(m).normalize());
      mat.compose(m.multiplyScalar(surfaceRadius(m) - 0.15), q, s.set(0.8 + rnd() * 0.5, k ? 0.6 + rnd() * 0.9 : 1.8, 0.8 + rnd() * 0.5));
      cones.setMatrixAt(i * PER + k, mat);
      cones.setColorAt(i * PER + k, color.clone().multiplyScalar(0.7 + rnd() * 0.7));
    }
  });
  world.add(cones);
}

/** A few real point lights that hop to whichever crystal clusters are closest to the ranger. */
class CrystalLights {
  readonly lights: THREE.PointLight[] = [];
  private at: number[] = [];
  private order: number[];

  constructor(parent: THREE.Object3D, private clusters: Cluster[], count: number) {
    this.order = clusters.map((_, i) => i);
    for (let i = 0; i < count; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 12, 1.4);
      parent.add(l);
      this.lights.push(l);
      this.at.push(-1);
    }
  }

  update(p: THREE.Vector3, dt: number, time: number): void {
    const cs = this.clusters;
    const active = this.lights.filter((l) => l.visible).length;
    this.order.sort((a, b) => cs[b].n.dot(p) - cs[a].n.dot(p));
    for (let i = 0; i < active; i++) {
      const l = this.lights[i];
      const rank = this.at[i] < 0 ? Infinity : this.order.indexOf(this.at[i]);
      if (rank < active) {
        const c = cs[this.at[i]];
        // Fades with distance from the ranger, so lights change hands without popping.
        const near = 1 - smooth(R * Math.acos(Math.min(1, c.n.dot(p))), 11, 19);
        const want = 13 * near * (0.85 + 0.15 * Math.sin(time * 1.7 + this.at[i]));
        l.intensity += (want - l.intensity) * Math.min(1, dt * 5);
        continue;
      }
      l.intensity -= l.intensity * Math.min(1, dt * 9);
      if (l.intensity > 0.2) continue;
      const free = this.order.slice(0, active).find((k) => !this.at.includes(k));
      if (free === undefined) continue;
      this.at[i] = free;
      l.intensity = 0;
      l.color.copy(cs[free].color).lerp(_c.set(0xffffff), 0.12);
      l.position.copy(cs[free].n).multiplyScalar(surfaceRadius(cs[free].n) + 1.7);
    }
  }
}

/** A huddle of leaning, tapering stone spikes standing within `r` metres of the origin. */
function spireGeometry(r: number, rnd: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  for (let i = 0; i < 6; i++) {
    const tall = i === 0 ? 5.4 : 2 + rnd() * 2.4;
    const w = r * (i === 0 ? 0.62 : 0.34 + rnd() * 0.16);
    const a = (i / 5) * Math.PI * 2 + rnd() * 0.5;
    const d = i === 0 ? 0 : r - w;
    const g = new THREE.CylinderGeometry(w * 0.16, w, tall, 6, 3).translate(0, tall / 2, 0).toNonIndexed();
    // Lean outward, more for the outer ones.
    m.makeRotationFromEuler(new THREE.Euler(Math.sin(a) * 0.2 * (i ? 1 : 0.5), rnd() * 6, -Math.cos(a) * 0.2 * (i ? 1 : 0.5)));
    m.setPosition(Math.cos(a) * d, 0, Math.sin(a) * d);
    parts.push(g.applyMatrix4(m));
  }
  return mergeGeometries(parts)!;
}

/** The rock and its surroundings: terrain, boulders, crystals, sky, and every light that turns with them. */
export class Environment {
  readonly boulders: Boulder[] = [];
  private time = { value: 0 };
  private pulse = { value: 1 };
  private pointScale = { value: 500 };
  private crystals: CrystalLights;

  constructor(world: THREE.Group) {
    const rnd = mulberry(1998);
    this.placeBoulders(world, rnd);
    const clusters = placeClusters(this.boulders, rnd);
    world.add(buildRock(clusters, rnd, this.pulse));
    buildCrystals(world, clusters, rnd);
    this.crystals = new CrystalLights(world, clusters, 3);

    const sun = new THREE.DirectionalLight(SUN_COLOR, 1.5);
    sun.position.copy(SUN_DIR).multiplyScalar(60);
    const shine = new THREE.DirectionalLight(SHINE_COLOR, 1.25);
    shine.position.copy(GIANT_DIR).multiplyScalar(60);
    world.add(sun, sun.target, shine, shine.target);

    buildSky(world, rnd);
    buildHaze(world);
    buildSpores(world, rnd, this.time, this.pointScale);
  }

  private placeBoulders(world: THREE.Group, rnd: () => number): void {
    const list = this.boulders;
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a8078, flatShading: true, roughness: 0.9 });
    const n = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    while (list.length < 13) {
      // Every third obstacle is an outcrop of tall spires, to break up the skyline.
      const spire = list.length % 3 === 0;
      seededUnit(rnd, n);
      const r = spire ? 1.3 + rnd() * 0.5 : 1 + rnd();
      if (n.angleTo(START_P) * R < 6 + r) continue;
      // The glowing craters stay open: they are arenas and landmarks.
      if (CRATERS.slice(0, FLOOR_GLOW.length).some((c) => craterDistance(n, c) < 1)) continue;
      // Leave gaps wide enough for a brute to squeeze through.
      if (list.some((b) => b.n.angleTo(n) * R < b.r + r + 3)) continue;
      list.push({ n: n.clone(), r, h: spire ? 4 : r * 1.3 });
      const mesh = new THREE.Mesh(spire ? spireGeometry(r, rnd) : new THREE.DodecahedronGeometry(r * 1.08), mat);
      mesh.matrixAutoUpdate = false;
      rotateTangent(anyTangent(n, fwd), n, rnd() * 6);
      surfaceMatrix(mesh.matrix, n, fwd, spire ? -0.6 : r * 0.3);
      mesh.castShadow = mesh.receiveShadow = true;
      world.add(mesh);
    }
  }

  setQuality(high: boolean): void {
    this.crystals.lights.forEach((l, i) => (l.visible = high || i < 1));
  }

  /** Pixels per metre at one metre's distance, for the point sprites. */
  setPointScale(v: number): void {
    this.pointScale.value = v;
  }

  update(p: THREE.Vector3, dt: number): void {
    this.time.value += dt;
    this.pulse.value = 0.85 + 0.25 * Math.sin(this.time.value * 1.3);
    this.crystals.update(p, dt, this.time.value);
  }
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
