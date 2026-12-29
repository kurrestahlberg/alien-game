import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PickupKind } from './config';
import { grainTexture } from './fx-textures';

/** Small modelled objects: pickups, grenades and what floats around them. */

/** Surface finish of a part: metalness, roughness, how strongly it shines by its own colour. */
type Finish = readonly [metal: number, rough: number, glow: number];
const PAINT: Finish = [0.25, 0.42, 0];
const STEEL: Finish = [0.9, 0.34, 0];
const RUBBER: Finish = [0, 0.85, 0];
const PLASTIC: Finish = [0, 0.5, 0];
const LIT: Finish = [0, 0.4, 3.2];
const SOFT_LIT: Finish = [0, 0.35, 1.1];

const DARK = 0x23262c;
const GUNMETAL = 0x4b5058;
const BRASS = 0xb98a3c;
const HALF = Math.PI / 2;
type V3 = readonly [number, number, number];

const _c = new THREE.Color();

/** Bake one primitive into the shared vertex format, so a whole prop is a single draw. */
function part(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, finish: Finish, at: V3 = [0, 0, 0], turn: V3 = [0, 0, 0]): THREE.BufferGeometry {
  let geo = g.index ? g.toNonIndexed() : g;
  geo = geo.clone();
  for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
  geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(...at));
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3), mat = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) {
    _c.toArray(col, i * 3);
    mat.set(finish, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aFinish', new THREE.BufferAttribute(mat, 3));
  return geo;
}
const box = (w: number, h: number, d: number, r = 0.03) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
const tube = (r1: number, r2: number, h: number, seg = 24) => new THREE.CylinderGeometry(r1, r2, h, seg);
const ring = (r: number, t: number, arc = Math.PI * 2) => new THREE.TorusGeometry(r, t, 8, 32, arc);
/** Solid of revolution from [radius, height] pairs. */
const lathe = (pts: [number, number][], seg = 24) => new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(...p)), seg);
/** A flat symbol with bevelled edges, facing +Z. */
function sign(points: [number, number][], depth: number): THREE.BufferGeometry {
  const s = new THREE.Shape(points.map((p) => new THREE.Vector2(...p)));
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2 });
}
const cross = (a: number, b: number): [number, number][] => [[-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b], [-a, -b], [-b, -b]];

function crate(color: THREE.Color): THREE.BufferGeometry[] {
  const p = [
    part(box(0.98, 0.24, 0.5, 0.035), GUNMETAL, PAINT, [0, -0.09, 0]),
    part(box(0.98, 0.15, 0.5, 0.04), GUNMETAL, PAINT, [0, 0.135, 0]),
    part(box(0.93, 0.05, 0.46, 0.01), color, LIT, [0, 0.045, 0]),
    part(box(0.5, 0.025, 0.34, 0.01), DARK, RUBBER, [0, 0.212, 0]),
  ];
  for (const s of [-1, 1]) {
    // Bumpers, feet, latches, painted panels and a carrying handle.
    for (const z of [-1, 1]) {
      p.push(part(box(0.13, 0.46, 0.13, 0.035), DARK, RUBBER, [s * 0.455, 0.01, z * 0.215]));
      p.push(part(box(0.09, 0.15, 0.045, 0.012), 0x9aa0a8, STEEL, [s * 0.24, 0.05, z * 0.262]));
      p.push(part(box(0.32, 0.13, 0.02, 0.008), color, PAINT, [0, -0.1, z * 0.256]));
      for (let k = 0; k < 3; k++) p.push(part(box(0.018, 0.15, 0.02, 0.006), DARK, PAINT, [s * (0.2 + k * 0.045), -0.1, z * 0.256]));
    }
    p.push(part(ring(0.085, 0.017, Math.PI), 0x9aa0a8, STEEL, [s * 0.5, 0, 0], [HALF, 0, -s * HALF]));
    p.push(part(box(0.26, 0.02, 0.05, 0.008), color, PAINT, [s * 0.22, 0.216, 0]));
  }
  return p;
}

function powerUp(kind: PickupKind, color: THREE.Color): THREE.BufferGeometry[] {
  const p: THREE.BufferGeometry[] = [];
  switch (kind) {
    case 'medkit': {
      const red = 0xc4141f;
      p.push(part(box(0.7, 0.46, 0.28, 0.06), 0xb4b2ac, PLASTIC));
      p.push(part(box(0.72, 0.03, 0.3, 0.012), 0x8d9096, PAINT, [0, 0.08, 0]));
      p.push(part(ring(0.11, 0.024, Math.PI), DARK, RUBBER, [0, 0.23, 0]));
      for (const s of [-1, 1]) {
        p.push(part(box(0.07, 0.11, 0.04, 0.012), 0xaab0b8, STEEL, [s * 0.24, 0.08, 0.14]));
        p.push(part(sign(cross(0.13, 0.045), 0.014), red, [0, 0.4, 0.9], [0, -0.06, s * 0.14], [0, s < 0 ? Math.PI : 0, 0]));
        p.push(part(box(0.09, 0.48, 0.3, 0.05), red, PLASTIC, [s * 0.32, 0, 0]));
      }
      break;
    }
    case 'shield':
      // Emitter puck with a glowing core held between three prongs.
      p.push(part(lathe([[0, -0.3], [0.3, -0.3], [0.34, -0.25], [0.34, -0.19], [0.24, -0.13], [0.14, -0.12], [0, -0.12]]), GUNMETAL, STEEL));
      p.push(part(ring(0.29, 0.02), color, LIT, [0, -0.17, 0], [HALF, 0, 0]));
      p.push(part(new THREE.SphereGeometry(0.15, 24, 16), color, [0, 0.15, 2.2], [0, 0.1, 0]));
      p.push(part(ring(0.22, 0.016), 0xaab0b8, STEEL, [0, 0.1, 0], [HALF, 0, 0]));
      for (let i = 0; i < 3; i++) {
        const t = (i / 3) * Math.PI * 2;
        p.push(part(box(0.05, 0.36, 0.07, 0.02), DARK, PAINT, [Math.sin(t) * 0.24, 0.03, Math.cos(t) * 0.24], [0, t, 0]));
        p.push(part(box(0.045, 0.07, 0.13, 0.02), 0xaab0b8, STEEL, [Math.sin(t) * 0.2, 0.22, Math.cos(t) * 0.2], [0.5, t, 0]));
      }
      break;
    case 'turret': {
      // The sentry folded for carrying: legs tucked under a twin-barrelled head.
      const grey = 0x7a818c;
      p.push(part(box(0.36, 0.24, 0.42, 0.05), grey, PAINT, [0, 0.12, 0]));
      p.push(part(box(0.3, 0.05, 0.3, 0.02), 0xd9781e, PAINT, [0, 0.255, -0.02]));
      p.push(part(tube(0.1, 0.13, 0.12), GUNMETAL, STEEL, [0, -0.05, 0]));
      p.push(part(new THREE.SphereGeometry(0.045, 16, 12), 0xff3a18, LIT, [0, 0.16, 0.21]));
      for (const s of [-1, 1]) {
        p.push(part(tube(0.032, 0.032, 0.34, 14), DARK, STEEL, [s * 0.1, 0.08, 0.32], [HALF, 0, 0]));
        p.push(part(tube(0.045, 0.045, 0.07, 14), DARK, STEEL, [s * 0.1, 0.08, 0.48], [HALF, 0, 0]));
        p.push(part(box(0.1, 0.17, 0.24, 0.03), DARK, PAINT, [s * 0.23, 0.11, -0.03]));
      }
      for (let i = 0; i < 3; i++) {
        const t = (i / 3) * Math.PI * 2;
        p.push(part(box(0.06, 0.32, 0.06, 0.02), GUNMETAL, STEEL, [Math.sin(t) * 0.15, -0.2, Math.cos(t) * 0.15], [Math.cos(t) * 0.12, 0, -Math.sin(t) * 0.12]));
        p.push(part(tube(0.055, 0.065, 0.035, 14), DARK, RUBBER, [Math.sin(t) * 0.18, -0.37, Math.cos(t) * 0.18]));
      }
      break;
    }
    case 'explosive':
      // Open ammunition can with a row of shells showing.
      p.push(part(box(0.52, 0.34, 0.3, 0.03), 0x47502f, PAINT, [0, -0.08, 0]));
      p.push(part(box(0.55, 0.04, 0.33, 0.015), 0x343b22, PAINT, [0, 0.09, 0]));
      p.push(part(box(0.54, 0.06, 0.31, 0.01), color, PAINT, [0, -0.1, 0]));
      for (let i = 0; i < 4; i++) {
        const x = (i - 1.5) * 0.115;
        p.push(part(lathe([[0.045, 0], [0.045, 0.13], [0.035, 0.15]], 16), BRASS, STEEL, [x, 0.06, 0]));
        p.push(part(lathe([[0.036, 0], [0.034, 0.05], [0.02, 0.11], [0, 0.13]], 16), color, SOFT_LIT, [x, 0.21, 0]));
      }
      for (const s of [-1, 1]) p.push(part(ring(0.07, 0.014, Math.PI), 0x9aa0a8, STEEL, [s * 0.265, -0.05, 0], [HALF, 0, -s * HALF]));
      break;
    case 'overdrive':
      // Energy cell: a glass column of plasma between machined caps.
      p.push(part(tube(0.12, 0.12, 0.42), color, [0, 0.2, 1.5]));
      for (const s of [-1, 1]) {
        p.push(part(lathe([[0, 0.11], [0.12, 0.11], [0.17, 0.08], [0.19, 0.05], [0.19, -0.04], [0.14, -0.05], [0, -0.05]]), GUNMETAL, STEEL, [0, s * 0.27, 0], [s < 0 ? Math.PI : 0, 0, 0]));
        p.push(part(ring(0.192, 0.012), color, LIT, [0, s * 0.27, 0], [HALF, 0, 0]));
        p.push(part(tube(0.05, 0.05, 0.05, 16), BRASS, STEEL, [0, s * 0.4, 0]));
      }
      for (let i = 0; i < 4; i++) {
        const t = (i / 4) * Math.PI * 2 + 0.4;
        p.push(part(tube(0.016, 0.016, 0.46, 10), 0xaab0b8, STEEL, [Math.sin(t) * 0.16, 0, Math.cos(t) * 0.16]));
      }
      for (let i = -1; i <= 1; i++) p.push(part(ring(0.135, 0.01), DARK, STEEL, [0, i * 0.1, 0], [HALF, 0, 0]));
      break;
    case 'speed':
      // Booster pack: twin tanks over glowing nozzles, joined by a harness plate.
      p.push(part(box(0.3, 0.36, 0.1, 0.03), DARK, PAINT, [0, 0.03, -0.05]));
      p.push(part(box(0.16, 0.05, 0.03, 0.01), color, LIT, [0, 0.12, -0.105]));
      for (const s of [-1, 1]) {
        p.push(part(lathe([[0, 0.34], [0.05, 0.33], [0.1, 0.28], [0.12, 0.21], [0.12, -0.15], [0.09, -0.2], [0, -0.2]]), 0xa4a9b0, PAINT, [s * 0.17, 0.02, 0.05]));
        p.push(part(tube(0.123, 0.123, 0.05), color, PAINT, [s * 0.17, 0.16, 0.05]));
        p.push(part(lathe([[0.05, 0.05], [0.055, 0], [0.09, -0.09], [0.105, -0.14], [0.09, -0.135], [0.05, -0.02]]), GUNMETAL, STEEL, [s * 0.17, -0.21, 0.05]));
        p.push(part(tube(0.05, 0.078, 0.07), color, LIT, [s * 0.17, -0.28, 0.05]));
        p.push(part(box(0.02, 0.2, 0.13, 0.008), color, PAINT, [s * 0.295, -0.08, 0.05]));
      }
      break;
    case 'nuke': {
      // A warhead in a carrying cradle.
      const hazard = 0xe0b020;
      p.push(part(lathe([[0, 0.46], [0.03, 0.45], [0.09, 0.36], [0.15, 0.22], [0.18, 0.06], [0.18, -0.16], [0.14, -0.27], [0.08, -0.32], [0, -0.32]], 32), 0xc9ccd2, [0.55, 0.3, 0]));
      p.push(part(tube(0.184, 0.184, 0.06, 32), hazard, PAINT, [0, 0.02, 0]));
      p.push(part(tube(0.185, 0.185, 0.025, 32), 0xbfe4ff, LIT, [0, -0.08, 0]));
      p.push(part(lathe([[0.06, 0.02], [0, 0.03]], 16), 0xbfe4ff, LIT, [0, 0.445, 0]));
      for (let i = 0; i < 4; i++) {
        const t = (i / 4) * Math.PI * 2 + Math.PI / 4;
        p.push(part(box(0.018, 0.22, 0.16, 0.008), 0x8b1a1a, PAINT, [Math.sin(t) * 0.18, -0.27, Math.cos(t) * 0.18], [0, t, 0]));
      }
      for (const y of [-0.2, 0.13]) p.push(part(ring(0.2, 0.018), DARK, STEEL, [0, y, 0], [HALF, 0, 0]));
      for (const s of [-1, 1]) p.push(part(tube(0.016, 0.016, 0.4, 10), DARK, STEEL, [s * 0.215, -0.03, 0]));
      break;
    }
    default:
      return crate(color);
  }
  return p;
}

/** Geometry of one kind of pickup, centred on its middle, about 0.8 m across. */
export function pickupGeometry(kind: PickupKind, color: THREE.Color): THREE.BufferGeometry {
  const g = mergeGeometries(powerUp(kind, color))!;
  g.computeBoundingSphere();
  return g;
}

/** Launcher round: a ribbed canister flying along +Z. */
export function grenadeGeometry(): THREE.BufferGeometry {
  const p = [
    part(lathe([[0, -0.2], [0.07, -0.2], [0.09, -0.17], [0.09, 0.1], [0.075, 0.16], [0.04, 0.2], [0, 0.21]], 18), 0x4a5336, PAINT),
    part(tube(0.093, 0.093, 0.035, 18), 0xe08a1e, PAINT, [0, 0.08, 0]),
    part(tube(0.05, 0.05, 0.03, 14), 0xff4010, LIT, [0, -0.205, 0]),
  ];
  for (let i = 0; i < 3; i++) p.push(part(ring(0.091, 0.008), DARK, STEEL, [0, -0.12 + i * 0.055, 0], [HALF, 0, 0]));
  return mergeGeometries(p)!.rotateX(HALF);
}

/** One material for every prop: colour, metalness, roughness and glow come from the vertices, wear from a noise texture. */
export function propMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  const grain = { value: grainTexture() };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uGrain = grain;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aFinish; varying vec3 vFinish; varying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish; vObj = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uGrain; varying vec3 vFinish; varying vec3 vObj;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 shine = diffuseColor.rgb * vFinish.z;
        vec4 wear = texture2D(uGrain, vObj.xy * 1.7 + vObj.zz * vec2(1.1, 0.7));
        float grime = smoothstep(0.35, 0.8, wear.a);
        float scuff = smoothstep(0.66, 0.8, texture2D(uGrain, vec2(vObj.z * 0.7 + vObj.x * 0.9, vObj.y * 5.0)).a);
        diffuseColor.rgb = mix(diffuseColor.rgb * (0.72 + 0.4 * (1.0 - grime)), vec3(0.34), scuff * 0.22 * step(0.1, vFinish.x));`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vFinish.y + (grime - 0.4) * 0.3 - scuff * 0.08, 0.08, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(vFinish.x + scuff * 0.3 * step(0.1, vFinish.x), 0.0, 1.0);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += shine;');
  };
  mat.customProgramCacheKey = () => 'prop';
  return mat;
}

export const BEACON_HEIGHT = 11;

/** Upright quad of light that turns to the camera about its own axis, plus a pool on the ground. */
export function beaconGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // aAt: across, along, and 1 for the pool lying on the ground.
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24), 3));
  g.setAttribute('aAt', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return g;
}

export function beaconMaterial(color: THREE.Color, time: THREE.IUniform<number>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: color.clone() }, uTime: time, uNoise: { value: grainTexture() } },
    vertexShader: /* glsl */ `
      attribute vec3 aAt; varying vec3 vAt;
      void main() {
        vAt = aAt;
        vec3 foot = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 up = normalize(mat3(modelViewMatrix) * vec3(0.0, 1.0, 0.0));
        vec3 p;
        if (aAt.z > 0.5) p = (modelViewMatrix * vec4(aAt.x * 1.15, 0.14, aAt.y * 1.15, 1.0)).xyz;
        else p = foot + up * aAt.y * ${BEACON_HEIGHT.toFixed(1)} + normalize(cross(up, -foot)) * aAt.x * (0.34 + 0.5 * aAt.y);
        gl_Position = projectionMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uTime; uniform sampler2D uNoise; varying vec3 vAt;
      void main() {
        float a;
        if (vAt.z > 0.5) {
          float r = length(vAt.xy);
          a = pow(max(0.0, 1.0 - r), 2.0) * 0.4;
        } else {
          // Lit haze: brightest near the ground, drifting upward, no edges anywhere.
          float haze = texture2D(uNoise, vec2(vAt.x * 0.16, vAt.y * 0.55 - uTime * 0.06)).a;
          float fine = texture2D(uNoise, vec2(vAt.x * 0.4 + 0.5, vAt.y * 1.9 - uTime * 0.14)).a;
          float body = exp(-vAt.x * vAt.x * 6.0) * (0.35 + 0.65 * haze) + exp(-vAt.x * vAt.x * 60.0) * 0.5 * (0.6 + 0.4 * fine);
          a = body * pow(1.0 - vAt.y, 2.2) * (1.0 - smoothstep(0.7, 1.0, abs(vAt.x))) * smoothstep(0.0, 0.05, vAt.y) * 0.62;
        }
        gl_FragColor = vec4(mix(uColor, vec3(dot(uColor, vec3(0.33))), 0.18) * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

/** Crisp floating name: white capitals with a dark outline and an underline in the pickup's colour. */
export function nameplate(text: string, color: number): THREE.Sprite {
  const W = 512, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const css = '#' + color.toString(16).padStart(6, '0');
  g.font = '700 58px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 12;
  g.strokeStyle = 'rgba(4,6,10,0.85)';
  g.strokeText(text, W / 2, 56);
  g.fillStyle = '#fff';
  g.fillText(text, W / 2, 56);
  // Tint without losing contrast.
  g.globalAlpha = 0.45;
  g.fillStyle = css;
  g.fillText(text, W / 2, 56);
  g.globalAlpha = 1;
  const w = Math.min(W - 40, g.measureText(text).width || 200);
  g.fillStyle = 'rgba(4,6,10,0.7)';
  g.fillRect((W - w) / 2 - 3, 95, w + 6, 12);
  g.fillStyle = css;
  g.fillRect((W - w) / 2, 98, w, 6);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(2.7, 0.675, 1);
  sp.renderOrder = 4;
  return sp;
}
