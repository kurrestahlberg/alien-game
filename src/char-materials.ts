import * as THREE from 'three';
import { daylight } from './daylight';

/**
 * Physically based materials for the characters. Both families read their
 * large-scale look from vertex attributes baked by char-mesh.ts and add
 * pixel-scale relief from a small generated texture, projected from three
 * sides in the model's rest pose so it sticks to the skin as it moves.
 */

const SIZE = 256;

const rand = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Tiling value noise with `period` lattice cells across the texture. */
function tiledNoise(period: number, seed: number): Float32Array {
  const r = rand(seed);
  const lat = Float32Array.from({ length: period * period }, r);
  const out = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const v = (y / SIZE) * period, j = Math.floor(v), fy = (v - j) ** 2 * (3 - 2 * (v - j));
    const j1 = (j + 1) % period;
    for (let x = 0; x < SIZE; x++) {
      const u = (x / SIZE) * period, i = Math.floor(u), fx = (u - i) ** 2 * (3 - 2 * (u - i));
      const i1 = (i + 1) % period;
      const a = lat[j * period + i], b = lat[j * period + i1], c = lat[j1 * period + i], d = lat[j1 * period + i1];
      out[y * SIZE + x] = a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    }
  }
  return out;
}

/** Tiling cell pattern: 0 in the creases between cells, 1 in their middles. */
function tiledCells(n: number, seed: number): Float32Array {
  const r = rand(seed);
  const px = Float32Array.from({ length: n * n }, r), py = Float32Array.from({ length: n * n }, r);
  const out = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = (x / SIZE) * n, v = (y / SIZE) * n;
    const i = Math.floor(u), j = Math.floor(v);
    let f1 = 9, f2 = 9;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const o = ((j + b + n) % n) * n + ((i + a + n) % n);
      const d = Math.hypot(i + a + 0.15 + px[o] * 0.7 - u, j + b + 0.15 + py[o] * 0.7 - v);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) f2 = d;
    }
    const e = Math.min(1, (f2 - f1) * 2.2);
    out[y * SIZE + x] = e * (2 - e);
  }
  return out;
}

/** Pack a height map as (dh/du, dh/dv, height, patches), mip-mapped. */
function detailTexture(height: Float32Array, patches: Float32Array, slope: number): THREE.DataTexture {
  const px = new Uint8Array(SIZE * SIZE * 4);
  const at = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const enc = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const o = (y * SIZE + x) * 4;
    px[o] = enc(0.5 + (at(x + 1, y) - at(x - 1, y)) * slope);
    px[o + 1] = enc(0.5 + (at(x, y + 1) - at(x, y - 1)) * slope);
    px[o + 2] = enc(at(x, y));
    px[o + 3] = enc(patches[y * SIZE + x]);
  }
  const t = new THREE.DataTexture(px, SIZE, SIZE, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const mix = (n: number, f: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => f(i));

let skin: THREE.DataTexture | null = null;
/** Pebbled, creased hide. */
function skinTexture(): THREE.DataTexture {
  if (skin) return skin;
  const big = tiledCells(9, 3), small = tiledCells(26, 4), n1 = tiledNoise(16, 5), n2 = tiledNoise(64, 6);
  const p1 = tiledNoise(3, 7), p2 = tiledNoise(7, 8), p3 = tiledNoise(18, 9);
  const N = SIZE * SIZE;
  skin = detailTexture(
    mix(N, (i) => big[i] * 0.4 + small[i] * 0.3 + n1[i] * 0.2 + n2[i] * 0.1),
    mix(N, (i) => p1[i] * 0.45 + p2[i] * 0.35 + p3[i] * 0.2),
    1.6,
  );
  return skin;
}

let plate: THREE.DataTexture | null = null;
/** Painted metal: faint orange peel, dents and scratches. */
function plateTexture(): THREE.DataTexture {
  if (plate) return plate;
  const n1 = tiledNoise(10, 21), n2 = tiledNoise(48, 22), n3 = tiledNoise(128, 23);
  const p1 = tiledNoise(5, 24), p2 = tiledNoise(17, 25), p3 = tiledNoise(60, 26);
  const N = SIZE * SIZE;
  const h = mix(N, (i) => 0.45 + n1[i] * 0.2 + n2[i] * 0.2 + n3[i] * 0.15);
  const r = rand(27);
  for (let k = 0; k < 90; k++) {
    let x = r() * SIZE, y = r() * SIZE;
    const a = r() * 6.28, len = 8 + r() * 46, depth = 0.08 + r() * 0.3;
    for (let s = 0; s < len; s++) {
      const o = (Math.floor(y + SIZE) % SIZE) * SIZE + (Math.floor(x + SIZE) % SIZE);
      h[o] -= depth * Math.sin((s / len) * Math.PI);
      x = (x + Math.cos(a) + SIZE) % SIZE;
      y = (y + Math.sin(a) + SIZE) % SIZE;
    }
  }
  plate = detailTexture(h, mix(N, (i) => p1[i] * 0.4 + p2[i] * 0.35 + p3[i] * 0.25), 1.1);
  return plate;
}

/** How one kind of alien moves; lengths are in model units. */
export interface Gait {
  /** half the length of a step */
  stride: number;
  lift: number;
  /** body bob, and roll/yaw sway in radians */
  bob: number;
  sway: number;
}

export interface AlienLook {
  /** detail texture repeats per model unit */
  tile: number;
  /** strength of the detail relief */
  bump: number;
  /** height of the lip between overlapping plates, in model units */
  lip: number;
  gait: Gait;
}

/**
 * Motion shared by the colour and shadow passes. aAnim (per instance) is
 * gait phase, age in seconds, glow intensity, excitement 0..1.
 */
const RIG_PARS = /* glsl */ `
attribute vec4 aRig;
attribute vec4 aAnim;
uniform vec4 uGait;
uniform float uCurve;
void moveCritter(inout vec3 p, inout vec3 n) {
  float w = aRig.x;
  float code = floor(aRig.z + 0.5);
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float t = aAnim.y;
  float follow = 1.0;
  if (code == 1.0) {
    // A leg: planted and sliding back for half the cycle, lifted and swung forward for the other half.
    float a = mod(aAnim.x + aRig.y, 6.2831853);
    float air = a < 3.1415927 ? sin(a) : 0.0;
    float reach = a < 3.1415927 ? -cos(a) : 1.0 - 2.0 * (a - 3.1415927) / 3.1415927;
    float knee = smoothstep(0.0, 0.55, w);
    p.z += uGait.x * reach * w;
    p.y += uGait.y * air * knee;
    p.x -= side * uGait.y * 0.35 * air * w;
    // The rock falls away under a wide stance.
    p.y -= uCurve * dot(p.xz, p.xz) * w;
    follow = 1.0 - smoothstep(0.0, 0.7, w);
  } else if (code == 2.0) {
    // Jaws: idle twitch, snapping when excited.
    float snap = mix(0.5 + 0.5 * sin(t * 5.0) * sin(t * 1.7), 0.5 + 0.5 * sin(t * 24.0), aAnim.w);
    p.x += side * w * (snap - 0.35) * 0.11;
  } else if (code == 3.0) {
    // Feelers and tails trail behind the motion of the body.
    p.x += w * w * (0.10 * sin(t * 3.1 + w * 2.0) + 0.05 * sin(aAnim.x));
    p.y += w * w * 0.05 * sin(t * 2.3 + w * 2.6 + side);
  } else {
    p += n * w * 0.035 * sin(t * (2.6 + 4.0 * aAnim.w) + p.z * 2.0);
  }
  float s = sin(aAnim.x), c = cos(aAnim.x);
  float roll = uGait.w * s * follow, yaw = uGait.w * 0.8 * c * follow;
  vec3 q = p;
  p.y += follow * uGait.z * (0.5 - 0.5 * cos(2.0 * aAnim.x)) + q.x * roll;
  p.x += q.z * yaw - (q.y - 0.4) * roll;
  p.z -= q.x * yaw;
  n = vec3(n.x + n.z * yaw - n.y * roll, n.y + n.x * roll, n.z - n.x * yaw);
}
`;

const REST_PARS = /* glsl */ `
varying vec3 vRest;
varying vec3 vRestN;
varying vec4 vSurf;
varying vec4 vMisc;
varying vec3 vAxX;
varying vec3 vAxY;
varying vec3 vTint;
`;

/** Samples the detail texture and bends `normal`; leaves relief in `dHeight` and patches in `dPatch`. */
const DETAIL = /* glsl */ `
vec3 dq = vRest * uTile;
vec3 dw = abs(normalize(vRestN));
#ifdef CHAR_SIMPLE
  dw = step(max(dw.yzx, dw.zxy), dw);
  vec2 duv = dw.x > 0.5 ? dq.zy : (dw.y > 0.5 ? dq.xz : dq.xy);
  vec4 ds = texture2D(uDetail, duv);
  vec2 dd = ds.rg * 2.0 - 1.0;
  vec3 dGrad = dw.x > 0.5 ? vec3(0.0, dd.y, dd.x) : (dw.y > 0.5 ? vec3(dd.x, 0.0, dd.y) : vec3(dd, 0.0));
  float dHeight = ds.b, dPatch = ds.a;
#else
  dw = dw * dw * dw;
  dw /= dw.x + dw.y + dw.z;
  vec4 dx = texture2D(uDetail, dq.zy), dy = texture2D(uDetail, dq.xz), dz = texture2D(uDetail, dq.xy);
  vec3 dGrad = dw.x * vec3(0.0, dx.g, dx.r) + dw.y * vec3(dy.r, 0.0, dy.g) + dw.z * vec3(dz.r, dz.g, 0.0);
  dGrad = dGrad * 2.0 - vec3(dw.y + dw.z, dw.x + dw.z, dw.x + dw.y);
  float dHeight = dw.x * dx.b + dw.y * dy.b + dw.z * dz.b;
  float dPatch = dw.x * dx.a + dw.y * dy.a + dw.z * dz.a;
#endif
`;

const BEND = /* glsl */ `
vec3 axX = normalize(vAxX), axY = normalize(vAxY);
vec3 vGrad = axX * dGrad.x + axY * dGrad.y + cross(axX, axY) * dGrad.z;
normal = normalize(normal - DETAIL_BUMP * (vGrad - normal * dot(vGrad, normal)));
`;

const REST_VERTEX = /* glsl */ `
vRest = position;
vRestN = normal;
vSurf = aSurf;
#ifdef USE_INSTANCING
  mat3 toView = normalMatrix * mat3(instanceMatrix);
#else
  mat3 toView = normalMatrix;
#endif
vAxX = toView[0];
vAxY = toView[1];
vTint = vec3(1.0);
#ifdef USE_INSTANCING_COLOR
  vTint = instanceColor.rgb;
#endif
`;

/** Baked occlusion: full on ambient light, partial on direct light (contact darkening). */
const OCCLUDE = /* glsl */ `
reflectedLight.indirectDiffuse *= dOcc;
reflectedLight.indirectSpecular *= dOcc * dOcc;
reflectedLight.directDiffuse *= mix(0.55, 1.0, dOcc);
reflectedLight.directSpecular *= mix(0.25, 1.0, dOcc);
`;

function patch(src: string, edits: [string, string][]): string {
  for (const [find, put] of edits) {
    if (!src.includes(find)) throw new Error(`shader chunk not found: ${find}`);
    src = src.replace(find, put);
  }
  return src;
}

export interface AlienMaterials {
  surface: THREE.MeshStandardMaterial;
  /** same motion for the shadow pass, or shadows would not match */
  depth: THREE.MeshDepthMaterial;
  distance: THREE.MeshDistanceMaterial;
}

/**
 * Hide, chitin and glowing tissue for one kind of alien. `curve` is the ground's
 * curvature in model units (scale / 2R): how far feet drop per squared unit of
 * reach. `simple` samples the detail texture once instead of three times.
 */
export function alienMaterials(look: AlienLook, simple: boolean, curve = 0): AlienMaterials {
  const { gait } = look;
  const uniforms = {
    uGait: { value: new THREE.Vector4(gait.stride, gait.lift, gait.bob, gait.sway) },
    uCurve: { value: curve },
    uDetail: { value: skinTexture() },
    uTile: { value: look.tile },
    uBump: { value: look.bump },
    uLip: { value: look.lip },
    uRim: daylight.uniforms.rim,
  };
  const surface = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  if (simple) surface.defines = { ...surface.defines, CHAR_SIMPLE: '' };
  surface.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = patch(sh.vertexShader, [
      ['#include <common>', `#include <common>\nattribute vec4 aSurf;\n${RIG_PARS}${REST_PARS}`],
      ['#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 moved = position;\nmoveCritter(moved, objectNormal);'],
      ['#include <begin_vertex>', `vec3 transformed = moved;\n${REST_VERTEX}\nvMisc = vec4(aAnim.z, aRig.w, 0.0, 0.0);`],
    ]);
    sh.fragmentShader = patch(sh.fragmentShader, [
      ['#include <common>', `#include <common>\n${REST_PARS}\nuniform sampler2D uDetail;\nuniform float uTile;\nuniform float uBump;\nuniform float uLip;\nuniform float uRim;\n#define DETAIL_BUMP (uBump * grain)`],
      ['#include <color_fragment>', `#include <color_fragment>
        ${DETAIL}
        float dGlow = vSurf.z;
        float dOcc = vSurf.x;
        // Overlapping plates: a lip and a dark seam wherever the plate coordinate passes a whole number.
        float pu = fract(vMisc.y), pw = fwidth(vMisc.y);
        float pOn = vSurf.w * (1.0 - smoothstep(0.12, 0.4, pw));
        float seam = smoothstep(0.80, 0.93, pu) * (1.0 - smoothstep(0.985, 1.0, pu)) + (1.0 - smoothstep(0.0, 0.05, pu));
        dOcc *= 1.0 - 0.75 * seam * pOn;
        // Polished chitin and horn show less of the hide's grain.
        float grain = mix(0.3, 1.0, smoothstep(0.32, 0.6, vSurf.y));
        dOcc *= mix(1.0, mix(0.55, 1.0, dHeight), grain);
        diffuseColor.rgb *= mix(1.0, mix(1.0, mix(0.5, 1.35, dHeight), grain) * mix(0.6, 1.4, dPatch) * (1.0 - 0.5 * seam * pOn), 1.0 - dGlow);`],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.y + (0.5 - dHeight) * 0.35 + (dPatch - 0.5) * 0.35, 0.12, 1.0);'],
      ['#include <normal_fragment_maps>', `
        ${BEND}
        {
          float slope = (pu < 0.82 ? 0.3 : -1.8) * uLip * pOn;
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 sg = sign(det) * (slope * dFdx(vMisc.y) * r1 + slope * dFdy(vMisc.y) * r2) * length(vAxX);
          normal = normalize(abs(det) * normal - sg);
        }`],
      ['#include <emissivemap_fragment>', `
        float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        // Lit from within: brightest where we look straight into it, mottled by the tissue on top.
        totalEmissiveRadiance += pow(diffuseColor.rgb, vec3(mix(1.9, 1.0, facing))) * dGlow * vMisc.x * (0.3 + 0.9 * facing * facing) * mix(0.35, 1.3, dHeight);
        // Hits and burning show even on the unlit side.
        totalEmissiveRadiance += max(vTint - 1.0, 0.0) * mix(0.03, 0.14, uRim);
        // Thin edges let a little sky light through; there is none at night, when only the eyes and sacs show.
        float rim = pow(1.0 - facing, 3.0);
        totalEmissiveRadiance += (vec3(0.05, 0.085, 0.2) + diffuseColor.rgb * 0.6) * rim * 0.5 * uRim * (1.0 - dGlow) * vSurf.x;`],
      ['#include <aomap_fragment>', OCCLUDE],
    ]);
  };
  const moveOnly = (m: THREE.Material) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uGait = uniforms.uGait;
      sh.uniforms.uCurve = uniforms.uCurve;
      sh.vertexShader = patch(sh.vertexShader, [
        ['#include <common>', `#include <common>\n${RIG_PARS}`],
        ['#include <begin_vertex>', '#include <begin_vertex>\nvec3 movedN = normal;\nmoveCritter(transformed, movedN);'],
      ]);
    };
  };
  const depth = new THREE.MeshDepthMaterial();
  const distance = new THREE.MeshDistanceMaterial();
  moveOnly(depth);
  moveOnly(distance);
  return { surface, depth, distance };
}

let suit: THREE.MeshStandardMaterial | null = null;
/** Worn painted armour, cloth, rubber and bare metal in one material; vertex attributes say which is which. */
export function suitMaterial(): THREE.MeshStandardMaterial {
  if (suit) return suit;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  const uniforms = { uDetail: { value: plateTexture() }, uTile: { value: 2.6 } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = patch(sh.vertexShader, [
      ['#include <common>', `#include <common>\nattribute vec4 aSurf;\nattribute vec4 aRig;\n${REST_PARS}`],
      ['#include <begin_vertex>', `#include <begin_vertex>\n${REST_VERTEX}\nvMisc = aRig;`],
    ]);
    sh.fragmentShader = patch(sh.fragmentShader, [
      ['#include <common>', `#include <common>\n${REST_PARS}\nuniform sampler2D uDetail;\nuniform float uTile;\n#define DETAIL_BUMP mix(0.22, 0.7, vMisc.y)`],
      ['#include <color_fragment>', `#include <color_fragment>
        ${DETAIL}
        float dOcc = vSurf.x;
        float metal = vSurf.w, rough = vSurf.y;
        // Paint rubs off on edges first, in patches; grime settles in the creases.
        float worn = smoothstep(0.5, 0.66, vMisc.x * 0.55 + (dPatch - 0.42) * 1.1) * (1.0 - vMisc.y) * (1.0 - 0.6 * metal);
        float grime = smoothstep(1.0, 0.45, dOcc + (dPatch - 0.5) * 1.1) * (1.0 - vMisc.y);
        diffuseColor.rgb *= mix(0.72, 1.2, dPatch) * mix(0.8, 1.1, dHeight);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.33, 0.35), worn * (1.0 - vSurf.z));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.036, 0.03), grime * 0.6 * (1.0 - vSurf.z));
        metal = mix(metal, 0.9, worn);
        rough = clamp(mix(rough, 0.38, worn) + grime * 0.25 + (dPatch - 0.5) * 0.3 + (0.6 - dHeight) * 0.3, 0.1, 1.0);`],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = rough;'],
      ['#include <metalnessmap_fragment>', 'float metalnessFactor = metal;'],
      ['#include <normal_fragment_maps>', BEND],
      ['#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * vSurf.z;'],
      ['#include <aomap_fragment>', OCCLUDE],
    ]);
  };
  return (suit = m);
}
