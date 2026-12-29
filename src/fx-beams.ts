import * as THREE from 'three';
import { R } from './config';
import { grainTexture } from './fx-textures';
import { surfaceRadius } from './sphere';

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _side = new THREE.Vector3();

const additive = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending } as const;

const STRIDE = 12;

/**
 * Glowing capsules facing the camera: a white-hot core in a coloured halo that
 * tapers toward the tail. With both ends in one place it is a round glow.
 */
export class Streaks {
  readonly mesh: THREE.Mesh;
  private data: Float32Array;
  private buffer: THREE.InstancedInterleavedBuffer;
  private geo = new THREE.InstancedBufferGeometry();
  private n = 0;

  constructor(readonly max: number) {
    this.data = new Float32Array(max * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    ['iHead', 'iTail', 'iCol'].forEach((name, i) => this.geo.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        ...additive,
        vertexShader: /* glsl */ `
          attribute vec4 iHead; attribute vec4 iTail; attribute vec4 iCol;
          varying vec3 vP; varying vec4 vCol; varying float vCore;
          void main() {
            vec3 a = (modelViewMatrix * vec4(iHead.xyz, 1.0)).xyz;
            vec3 b = (modelViewMatrix * vec4(iTail.xyz, 1.0)).xyz;
            float w = iHead.w;
            vec3 eye = normalize(-a);
            vec3 seen = a - b;
            seen -= eye * dot(seen, eye);
            float len = length(seen);
            vec3 axis = len > 1e-3 ? seen / len : normalize(cross(eye, vec3(1.0, 0.0, 0.0)));
            vec3 side = cross(axis, eye);
            vec3 p = mix(b, a, position.y) + axis * (position.y * 2.0 - 1.0) * w + side * position.x * w;
            // Across, along (from the tail) and total length, in units of the half-width.
            vP = vec3(position.x, position.y * (len / w + 2.0) - 1.0, len / w);
            vCol = iCol; vCore = iTail.w;
            gl_Position = projectionMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vP; varying vec4 vCol; varying float vCore;
          void main() {
            float y = clamp(vP.y, 0.0, vP.z);
            float along = vP.z > 0.01 ? y / vP.z : 1.0;
            float d = length(vec2(vP.x, vP.y - y));
            float slim = mix(0.3, 1.0, along);
            float halo = exp(-d * d * 7.0 / (slim * slim)) * along * along * (1.0 - smoothstep(0.7, 1.0, d));
            float core = vCore > 0.0 ? (1.0 - smoothstep(vCore * slim * 0.35, vCore * slim, d)) * along : 0.0;
            vec3 col = vCol.rgb * halo * 0.55 + (vCol.rgb * 0.8 + vec3(0.3) * max(vCol.r, max(vCol.g, vCol.b))) * core * 1.5;
            gl_FragColor = vec4(col * vCol.a, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  begin(): void {
    this.n = 0;
  }

  /** `width` is the radius of the halo in metres, `core` the hot part's share of it. */
  add(head: THREE.Vector3, tail: THREE.Vector3, width: number, core: number, c: THREE.Color, strength = 1): void {
    if (this.n >= this.max) return;
    const o = this.n++ * STRIDE, d = this.data;
    d[o] = head.x; d[o + 1] = head.y; d[o + 2] = head.z; d[o + 3] = width;
    d[o + 4] = tail.x; d[o + 5] = tail.y; d[o + 6] = tail.z; d[o + 7] = core;
    d[o + 8] = c.r; d[o + 9] = c.g; d[o + 10] = c.b; d[o + 11] = strength;
  }

  end(): void {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.n * STRIDE);
    this.buffer.needsUpdate = true;
  }
}

const TRAILS = 6;
const POINTS = 97;
/** Seconds the air glows after the lance has passed. */
export const TRAIL_LIFE = 0.85;

export interface Trail {
  /** where the shot started and its heading there */
  n: THREE.Vector3;
  d: THREE.Vector3;
  h: number;
  /** sideways offset at the muzzle, faded out along the flight */
  offset: number;
  /** angle flown so far, and radians per second */
  angle: number;
  rate: number;
  flying: boolean;
  /** seconds since the shot ended */
  spent: number;
  active: boolean;
}

/** The part of a trail still glowing, as angles from its start; empty when `from >= to`. */
export function trailSpan(t: Pick<Trail, 'angle' | 'rate' | 'spent'>): [from: number, to: number] {
  return [Math.max(0, t.angle - t.rate * (TRAIL_LIFE - t.spent)), t.angle];
}

/** Age in seconds of the trail at angle `a`. */
export function trailAge(t: Pick<Trail, 'angle' | 'rate' | 'spent'>, a: number): number {
  return t.spent + (t.angle - a) / t.rate;
}

/** Ribbons of ionised gas left along the lance's great circle, following the terrain. */
export class Trails {
  readonly mesh: THREE.Mesh;
  readonly items: Trail[] = [];
  private pos: THREE.BufferAttribute;
  private tan: THREE.BufferAttribute;
  private info: THREE.BufferAttribute;
  private time: THREE.IUniform<number> = { value: 0 };
  private grain: THREE.IUniform<THREE.Texture | null> = { value: null };

  constructor() {
    const verts = TRAILS * POINTS * 2;
    const index: number[] = [];
    for (let t = 0; t < TRAILS; t++) {
      this.items.push({ n: new THREE.Vector3(), d: new THREE.Vector3(), h: 1, offset: 0, angle: 0, rate: 1, flying: false, spent: 0, active: false });
      for (let i = 0; i < POINTS - 1; i++) {
        const a = (t * POINTS + i) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const attr = (n: number) => new THREE.BufferAttribute(new Float32Array(verts * n), n).setUsage(THREE.DynamicDrawUsage);
    this.pos = attr(3);
    this.tan = attr(3);
    this.info = attr(3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('aPos', this.pos);
    geo.setAttribute('aTan', this.tan);
    geo.setAttribute('aInfo', this.info);
    geo.setIndex(index);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        ...additive,
        uniforms: { uNoise: this.grain, uTime: this.time },
        vertexShader: /* glsl */ `
          attribute vec3 aPos; attribute vec3 aTan; attribute vec3 aInfo;
          varying vec3 vInfo;
          void main() {
            vInfo = aInfo;
            vec3 p = (modelViewMatrix * vec4(aPos, 1.0)).xyz;
            vec3 t = mat3(modelViewMatrix) * aTan;
            // The gas spreads as it cools.
            p += normalize(cross(t, -p)) * aInfo.x * (0.2 + 0.42 * aInfo.y);
            gl_Position = projectionMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uNoise; uniform float uTime;
          varying vec3 vInfo;
          void main() {
            float age = clamp(vInfo.y, 0.0, 1.0), left = 1.0 - age;
            float a = texture2D(uNoise, vec2(vInfo.z * 0.21, vInfo.x * 0.12 + uTime * 0.25)).a;
            float b = texture2D(uNoise, vec2(vInfo.z * 0.6 - uTime * 0.3, vInfo.x * 0.3 + 0.4)).a;
            // The core writhes and frays into filaments with age.
            float x = vInfo.x + (a - 0.5) * 1.5 * age;
            float core = exp(-x * x * mix(70.0, 26.0, age)) * left * left * left;
            float wisp = smoothstep(0.42 + 0.3 * age, 0.95, b + 0.42 * (1.0 - abs(x) * 1.6)) * (1.0 - smoothstep(0.35, 1.0, abs(vInfo.x))) * left;
            vec3 col = vec3(3.0, 2.2, 3.4) * core + vec3(1.05, 0.2, 1.5) * (wisp * 0.75 + exp(-x * x * 7.0) * 0.25 * left * left);
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 3;
  }

  /** Begin a trail; keep the result and call `advance` as the shot flies. */
  start(n: THREE.Vector3, d: THREE.Vector3, h: number, speed: number, offset = 0): Trail {
    this.grain.value ??= grainTexture();
    let t = this.items.find((x) => !x.active);
    // All busy: the one fading longest gives way.
    t ??= this.items.reduce((a, b) => (b.spent > a.spent ? b : a));
    t.n.copy(n);
    t.d.copy(d);
    t.h = h;
    t.offset = offset;
    t.rate = speed / R;
    t.angle = t.spent = 0;
    t.flying = t.active = true;
    return t;
  }

  update(dt: number): void {
    this.time.value += dt;
    for (const t of this.items) {
      if (!t.active || t.flying) continue;
      t.spent += dt;
      if (t.spent >= TRAIL_LIFE) t.active = false;
    }
  }

  clear(): void {
    for (const t of this.items) t.active = t.flying = false;
    this.mesh.visible = false;
  }

  /** Lay the ribbons out along their arcs. `muzzle` metres are left clear at the start. */
  render(muzzle = 1.2): void {
    let any = false;
    this.items.forEach((t, k) => {
      let o = k * POINTS * 2;
      const [from, to] = t.active ? trailSpan(t) : [0, 0];
      const first = Math.max(from, muzzle / R);
      _side.crossVectors(t.d, t.n).multiplyScalar(t.offset);
      any ||= t.active && to > first;
      for (let i = 0; i < POINTS; i++, o += 2) {
        const a = first + (to - first) * (i / (POINTS - 1));
        if (!t.active || to <= first) {
          // Collapsed triangles draw nothing.
          this.pos.setXYZ(o, 0, 0, 0);
          this.pos.setXYZ(o + 1, 0, 0, 0);
          continue;
        }
        _v.copy(t.n).multiplyScalar(Math.cos(a)).addScaledVector(t.d, Math.sin(a));
        _w.copy(t.d).multiplyScalar(Math.cos(a)).addScaledVector(t.n, -Math.sin(a));
        _v.multiplyScalar(surfaceRadius(_v) + t.h).addScaledVector(_side, Math.max(0, 1 - (a * R) / 9));
        const age = trailAge(t, a) / TRAIL_LIFE;
        for (let s = 0; s < 2; s++) {
          this.pos.setXYZ(o + s, _v.x, _v.y, _v.z);
          this.tan.setXYZ(o + s, _w.x, _w.y, _w.z);
          this.info.setXYZ(o + s, s * 2 - 1, age, a * R);
        }
      }
    });
    this.mesh.visible = any;
    if (any) this.pos.needsUpdate = this.tan.needsUpdate = this.info.needsUpdate = true;
  }
}
