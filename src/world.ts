import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { R } from './config';
import { SPIN_AXIS, SUN_DIR, daylight } from './daylight';
import { advance, anyTangent, randomUnit, rotateTangent, surfaceMatrix, surfaceNormal, surfaceRadius } from './sphere';
import { CRATERS, noise, type Crater } from './terrain';
import { crystalGeometry, dressStone, shadowProxy, spireGeometry, stoneGeometry, terrainGeometry, type GroundPaint } from './world-geometry';
import { crystalMaterial, rockMaterial } from './world-material';
import { BAND, GIANT_DIR, buildSky, surroundings } from './world-sky';
import { WorldTextures } from './world-textures';

/** Where a run starts: standing on +Y, facing -Z. */
export const START_P = new THREE.Vector3(0, 1, 0);
export const START_F = new THREE.Vector3(0, 0, -1);

const NOON_COLOR = new THREE.Color(0xfff3e2);
const LOW_SUN_COLOR = new THREE.Color(0xff9a52);
/** The sun shines equally strong at all hours; the rock turns away from it. */
const SUN_POWER = 10;
const SHINE_COLOR = 0xffa680;
/** How far the sun may move, in radians, before the low preset draws its shadows again. */
const SHADOW_STEP = THREE.MathUtils.degToRad(1.5);
/** Layer of the things that never move; the low preset's sun shadows are drawn from it alone. */
const STATIC = 1;

export interface Boulder {
  n: THREE.Vector3;
  /** collision radius in metres */
  r: number;
  /** how high above the ground it stops shots */
  h: number;
}

export interface Cluster {
  n: THREE.Vector3;
  color: THREE.Color;
}

/** Small seeded generator, so the rock has the same landmarks every run. */
export function mulberry(seed: number): () => number {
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
const FLOOR_GLOW = [new THREE.Color(0x18d0b8), new THREE.Color(0xff3a72), new THREE.Color(0xff8a1c)];

/** Pools of light on the ground round the crystals: small, so that they are marks in the dark and do not lift it. */
function groundGlow(n: THREE.Vector3, clusters: Cluster[], out: THREE.Color): void {
  out.setRGB(0, 0, 0);
  for (const c of clusters) {
    const d = R * Math.acos(Math.min(1, n.dot(c.n)));
    if (d < 2.8) out.add(_c.copy(c.color).multiplyScalar(0.32 * (1 - d / 2.8) ** 2));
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


const DUST = new THREE.Color(0x8d857b);
const RUST = new THREE.Color(0x86684f);
const PALE = new THREE.Color(0xaaa196);
const FLOOR = new THREE.Color(0x55524f);
const STONE = new THREE.Color(0x8c837a);

/** The large-scale colours of the ground; everything finer comes from the material's tiles. */
function groundPaint(clusters: Cluster[], boulders: Boulder[]): GroundPaint {
  return {
    color(n, h, steep, open, out) {
      const patch = noise(n.x * 3 + 9, n.y * 3 + 9, n.z * 3 + 9) * 0.7 + noise(n.x * 11 + 40, n.y * 11 + 40, n.z * 11 + 40) * 0.3;
      out.copy(DUST).lerp(RUST, smooth(patch, 0.42, 0.66));
      // Fine pale dust is blown off the heights and dark dust gathers in the hollows.
      out.lerp(PALE, smooth(h, 0.6, 2.6) * 0.65);
      out.lerp(FLOOR, smooth(-h, 0.4, 2) * 0.6);
      let bare = smooth(steep, 0.015, 0.07) * 0.55 + smooth(patch, 0.55, 0.8) * 0.3 + (1 - smooth(open, 0.7, 0.95)) * 0.1;
      CRATERS.forEach((c, i) => {
        const q = craterDistance(n, c);
        if (q > 1.7) return;
        // Impacts throw fresh, bright rock over their rims.
        const fresh = Math.exp(-(((q - 1.05) / 0.22) ** 2));
        out.multiplyScalar(1 + 0.4 * fresh);
        bare += 0.4 * fresh;
        if (i < FLOOR_GLOW.length) out.multiplyScalar(1 - 0.35 * (1 - smooth(q, 0.3, 0.85)));
      });
      return Math.min(1, bare);
    },
    glow: (n, out) => groundGlow(n, clusters, out),
    crack: fissures,
    shade(n) {
      let k = 1;
      for (const b of boulders) {
        const d = R * n.angleTo(b.n) - b.r;
        if (d < 1.1) k *= 0.45 + 0.55 * smooth(d, -0.4, 1.1);
      }
      for (const c of clusters) k *= 0.75 + 0.25 * smooth(R * n.angleTo(c.n), 0.1, 0.8);
      return k;
    },
  };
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

/**
 * Where the obstacles stand. Gameplay depends on this, so it draws random
 * numbers in a fixed order: changing how a boulder looks must not move it.
 */
export function placeBoulders(rnd: () => number): (Boulder & { spire: boolean; fwd: THREE.Vector3 })[] {
  const list: (Boulder & { spire: boolean; fwd: THREE.Vector3 })[] = [];
  const n = new THREE.Vector3();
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
    // The first outcrops were shaped with 22 draws from this generator; skipping as many keeps the map as it was.
    if (spire) for (let i = 0; i < 22; i++) rnd();
    const fwd = rotateTangent(anyTangent(n, new THREE.Vector3()), n, rnd() * 6);
    list.push({ n: n.clone(), r, h: spire ? 4 : r * 1.3, spire, fwd });
  }
  return list;
}

export function placeClusters(boulders: Boulder[], rnd: () => number): Cluster[] {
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
        const want = 13 * daylight.level.crystals * near * (0.85 + 0.15 * Math.sin(time * 1.7 + this.at[i]));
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

function buildCrystals(world: THREE.Group, clusters: Cluster[], rnd: () => number, pulse: { value: number }): void {
  const PER = 9;
  const mesh = new THREE.InstancedMesh(crystalGeometry(), crystalMaterial(pulse), clusters.length * PER);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  const m = new THREE.Vector3();
  const t = new THREE.Vector3();
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const s = new THREE.Vector3();
  clusters.forEach(({ n, color }, i) => {
    for (let k = 0; k < PER; k++) {
      // One tall crystal, a ring of lesser ones, and splinters round the edge.
      const rank = k === 0 ? 0 : k < 5 ? 1 : 2;
      anyTangent(n, t);
      rotateTangent(t, n, k * 2.4 + rnd());
      m.copy(n);
      const lean = t.clone();
      advance(m, t, rank ? 0.14 * rank + rnd() * 0.2 : 0);
      q.setFromUnitVectors(up, lean.multiplyScalar(rank ? 0.22 + rnd() * 0.45 : 0.08).add(m).normalize());
      q.multiply(turn.setFromAxisAngle(up, rnd() * 6));
      const tall = rank === 0 ? 1.95 : rank === 1 ? 0.8 + rnd() * 0.65 : 0.3 + rnd() * 0.35;
      const wide = (rank === 2 ? 0.45 : 0.85) + rnd() * 0.35;
      mat.compose(m.multiplyScalar(surfaceRadius(m) - 0.06), q, s.set(wide, tall, wide));
      mesh.setMatrixAt(i * PER + k, mat);
      mesh.setColorAt(i * PER + k, color.clone().multiplyScalar(0.75 + rnd() * 0.5));
    }
  });
  world.add(mesh);
}

/** Loose stones scattered over the ground. They are too small to stop anyone. */
function buildRubble(boulders: Boulder[], mat: THREE.Material, high: boolean): THREE.InstancedMesh[] {
  const rnd = mulberry(77);
  const n = new THREE.Vector3(), fwd = new THREE.Vector3(), nrm = new THREE.Vector3();
  const place = new THREE.Matrix4(), size = new THREE.Matrix4(), tint = new THREE.Color();
  const make = (seg: number, count: number, lo: number, hi: number): THREE.InstancedMesh => {
    const geo = stoneGeometry(seg, rnd, 9);
    const pos = geo.getAttribute('position');
    const mats = new Float32Array(pos.count * 2), white = new Float32Array(pos.count * 3).fill(1), none = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      mats[i * 2] = 0.85;
      mats[i * 2 + 1] = 0.35 + 0.65 * smooth(pos.getY(i), -0.4, 0.5);
    }
    geo.setAttribute('aMat', new THREE.BufferAttribute(mats, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(white, 3));
    geo.setAttribute('aGlow', new THREE.BufferAttribute(none, 3));
    geo.setAttribute('aCrack', new THREE.BufferAttribute(none, 3));
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    for (let i = 0; i < count; ) {
      seededUnit(rnd, n);
      // Rubble lies in drifts, and below the boulders it broke off.
      const drift = noise(n.x * 5 + 12, n.y * 5 + 12, n.z * 5 + 12);
      const near = boulders.some((b) => R * n.angleTo(b.n) < b.r + 1.6);
      if (rnd() > smooth(drift, 0.4, 0.75) + (near ? 0.6 : 0.06)) continue;
      const r = lo + (hi - lo) * rnd() ** 3;
      rotateTangent(anyTangent(n, fwd), n, rnd() * 6);
      surfaceMatrix(place, n, fwd, r * 0.05);
      size.makeScale(r * (0.8 + rnd() * 0.5), r * (0.5 + rnd() * 0.35), r * (0.8 + rnd() * 0.5));
      mesh.setMatrixAt(i, place.multiply(size));
      const steep = 1 - surfaceNormal(n, nrm).dot(n);
      mesh.setColorAt(i, tint.copy(STONE).lerp(RUST, drift * 0.7).multiplyScalar(0.75 + rnd() * 0.5 - steep));
      i++;
    }
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  };
  const stones = [
    make(high ? 5 : 3, high ? 130 : 70, 0.1, 0.34),
    make(high ? 5 : 3, high ? 130 : 70, 0.1, 0.3),
    make(high ? 3 : 2, high ? 900 : 260, 0.035, 0.11),
  ];
  // Pebbles are too small for the shadow map to resolve.
  stones[0].castShadow = stones[1].castShadow = true;
  return stones;
}

/** Triangles spent on each preset: cells along a cube edge for the ground and the boulders, detail level of the spires. */
const DETAIL = { high: { ground: 104, boulder: 20, spire: 2 }, low: { ground: 60, boulder: 10, spire: 1 } } as const;

function buildStone(boulders: ReturnType<typeof placeBoulders>, clusters: Cluster[], mat: THREE.Material, high: boolean): THREE.Group {
  const detail = DETAIL[high ? 'high' : 'low'];
  const group = new THREE.Group();
  const ground = new THREE.Mesh(terrainGeometry(detail.ground, groundPaint(clusters, boulders)), mat);
  ground.receiveShadow = true;

  const m = new THREE.Matrix4();
  const parts = boulders.map((b, i) => {
    const rnd = mulberry(300 + i);
    const geo = b.spire ? spireGeometry(b.r, rnd, detail.spire) : stoneGeometry(detail.boulder, rnd).scale(b.r * 1.12, b.r * 1.05, b.r * 1.12);
    return geo.applyMatrix4(surfaceMatrix(m, b.n, b.fwd, b.spire ? -0.6 : b.r * 0.3));
  });
  const stones = new THREE.Mesh(dressStone(mergeGeometries(parts)!, STONE), mat);
  stones.castShadow = stones.receiveShadow = true;
  stones.layers.enable(STATIC);

  // The ground casts its shadow through a cheap stand-in that no camera sees.
  const proxy = new THREE.Mesh(shadowProxy(high ? 44 : 32), new THREE.MeshBasicMaterial());
  proxy.castShadow = true;
  proxy.layers.set(STATIC);
  group.add(ground, stones, proxy, ...buildRubble(boulders, mat, high));
  return group;
}

/** The rock and its surroundings: terrain, boulders, crystals, sky, and every light that turns with them. */
export class Environment {
  readonly boulders: Boulder[];
  readonly textures: WorldTextures;
  readonly sun: THREE.DirectionalLight;
  /** everything in the sky, and the lights that come from there; turned by the time of day */
  private sky = new THREE.Group();
  private shine: THREE.DirectionalLight;
  private time = { value: 0 };
  private pulse = { value: 1 };
  private pointScale = { value: 500 };
  private crystals: CrystalLights;
  private stone: Partial<Record<'high' | 'low', THREE.Group>> = {};
  private clusters: Cluster[];
  private placed: ReturnType<typeof placeBoulders>;
  private high = true;
  /** low preset: the shadow matrix, in the rock's frame, and the sun's direction for which the shadow map was drawn */
  private frozen: THREE.Matrix4 | null = null;
  private frozenSun = new THREE.Vector3();
  private inverse = new THREE.Matrix4();

  constructor(private world: THREE.Group) {
    const rnd = mulberry(1998);
    this.boulders = this.placed = placeBoulders(rnd);
    const clusters = (this.clusters = placeClusters(this.boulders, rnd));
    this.textures = new WorldTextures(BAND, surroundings());
    buildCrystals(world, clusters, rnd, this.pulse);
    this.crystals = new CrystalLights(world, clusters, 3);

    const { sky } = this;
    world.add(sky);
    const sun = (this.sun = new THREE.DirectionalLight(NOON_COLOR, SUN_POWER));
    sun.position.copy(SUN_DIR).multiplyScalar(60);
    // The map covers the whole rock and is aligned with the rock's axis (see beforeRender), so running
    // about does not disturb it and the turning sky moves shadows across it in one direction only.
    const cam = sun.shadow.camera;
    cam.left = cam.bottom = -23;
    cam.right = cam.top = 23;
    cam.near = 30;
    cam.far = 85;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.05;
    sun.castShadow = true;
    const shine = (this.shine = new THREE.DirectionalLight(SHINE_COLOR, 0));
    shine.position.copy(GIANT_DIR).multiplyScalar(60);
    sky.add(sun, sun.target, shine, shine.target);

    buildSky(sky, rnd, this.textures, this.pointScale);
    buildSpores(world, rnd, this.time, this.pointScale);
  }

  /** Builds what the preset needs on first use, and repaints the textures. */
  setQuality(high: boolean, renderer: THREE.WebGLRenderer): void {
    this.high = high;
    this.crystals.lights.forEach((l, i) => (l.visible = high || i < 1));
    const key = high ? 'high' : 'low';
    performance.mark('stone');
    if (!this.stone[key]) this.world.add((this.stone[key] = buildStone(this.placed, this.clusters, rockMaterial(this.textures, this.pulse, high), high)));
    for (const k of ['high', 'low'] as const) if (this.stone[k]) this.stone[k].visible = k === key;
    performance.measure('phobos-geometry', 'stone');

    const shadow = this.sun.shadow;
    const size = high ? 2048 : 1024;
    if (shadow.mapSize.x !== size) shadow.map?.dispose(), (shadow.map = null);
    shadow.mapSize.set(size, size);
    shadow.radius = high ? 2.2 : 1.5;
    // High redraws the sun's shadows every frame. Low draws those of the landscape now and then, as the sun moves.
    shadow.autoUpdate = high;
    shadow.camera.layers.set(STATIC);
    if (high) shadow.camera.layers.enable(0);
    this.repaint(renderer);
  }

  /** Paint the generated textures again, after a change of preset or a lost GL context. */
  repaint(renderer: THREE.WebGLRenderer): void {
    performance.mark('textures');
    this.textures.bake(renderer, this.high);
    performance.measure('phobos-textures', 'textures');
    this.frozen = null;
    this.sun.shadow.needsUpdate = true;
  }

  /** Turn the sky and set its lights for the current hour. */
  applyDaylight(): void {
    this.sky.quaternion.copy(daylight.turn);
    this.sun.color.lerpColors(NOON_COLOR, LOW_SUN_COLOR, daylight.uniforms.warm.value);
    this.shine.intensity = daylight.level.shine;
  }

  /** Call around drawing the scene, with the rock in its final position. */
  beforeRender(): void {
    const { shadow } = this.sun;
    shadow.camera.up.copy(SPIN_AXIS).applyQuaternion(this.world.quaternion);
    if (this.high) return;
    if (this.frozen && this.frozenSun.angleTo(daylight.sun) > SHADOW_STEP) {
      this.frozen = null;
      shadow.needsUpdate = true;
    }
    if (!this.frozen) return;
    this.world.updateMatrixWorld();
    shadow.matrix.multiplyMatrices(this.frozen, this.inverse.copy(this.world.matrixWorld).invert());
  }

  afterRender(): void {
    if (this.high || this.frozen) return;
    this.frozen = this.sun.shadow.matrix.clone().multiply(this.world.matrixWorld);
    this.frozenSun.copy(daylight.sun);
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
