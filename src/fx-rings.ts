import * as THREE from 'three';
import { R } from './config';
import { daylight } from './daylight';
import { P, type Particles } from './fx-particles';
import { grainTexture } from './fx-textures';
import { anyTangent, surfaceRadius } from './sphere';

const _v = new THREE.Vector3();
const _t = new THREE.Vector3();
const _w = new THREE.Vector3();

const SEGMENTS = 144;
/** Cross-section from the trailing edge to the front: offset along the ground and height, in units of the ring's size. */
const PROFILE = [[-6.5, 0.1], [-4.4, 0.7], [-2.6, 1.3], [-1.1, 1.8], [-0.1, 1.7], [0.45, 0.8], [0.65, 0.02]] as const;
const ROWS = PROFILE.length;

interface Ring {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  pos: THREE.BufferAttribute;
  n: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  angle: number;
  maxAngle: number;
  rate: number;
  /** covers the whole rock: drawn taller and brighter */
  great: boolean;
  dustDebt: number;
  active: boolean;
}

/** Size of the cross-section, in metres, when the ring has opened to `angle`: delicate for blasts, a wall for the shockwave. */
export function crestSize(angle: number, great: boolean): number {
  return great ? 0.12 + 0.42 * Math.sqrt(Math.max(0, Math.sin(angle))) : 0.08 + 0.3 * Math.sin(angle);
}

const vertexShader = /* glsl */ `
  attribute vec3 aPos; attribute vec2 aAt;
  varying vec2 vAt;
  void main() {
    vAt = aAt;
    vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
    gl_Position = projectionMatrix * mv;
    // Judge depth from slightly nearer, so bumps in the ground do not bite pieces out of the skirt.
    vec4 near = projectionMatrix * vec4(mv.xy, min(mv.z + 0.5, -0.12), 1.0);
    gl_Position.z = near.z / near.w * gl_Position.w;
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uNoise; uniform vec3 uColor; uniform float uFade; uniform float uTurns; uniform float uTime; uniform float uDust; uniform float uGlow; uniform float uLit;
  varying vec2 vAt;
  void main() {
    // x runs round the ring, y from the trailing edge (0) to the front (1).
    vec2 q = vec2(vAt.x * uTurns, vAt.y);
    float a = texture2D(uNoise, vec2(q.x, q.y * 0.35 - uTime * 0.55)).a;
    float b = texture2D(uNoise, vec2(q.x * 2.7 + 0.3, q.y * 0.9 - uTime * 1.1)).a;
    float n = a * 0.65 + b * 0.35;
    float ragged = vAt.y + (a - 0.5) * 0.16;
    float front = (1.0 - smoothstep(0.92, 1.0, ragged)) * smoothstep(0.3 + 0.45 * (1.0 - b), 0.95, ragged) * (1.0 - smoothstep(0.94, 1.0, vAt.y));
    float body = smoothstep(0.0, 0.8, vAt.y) * (1.0 - smoothstep(0.86, 1.0, ragged)) * (1.0 - smoothstep(0.94, 1.0, vAt.y));
    // Dust torn into streaks behind the front.
    float dust = body * smoothstep(0.75 - 0.5 * body, 1.15 - 0.4 * body, n + 0.15) * uFade;
    float edge = front * (0.1 + 2.0 * n * n * n) * uFade;
    vec3 col = uColor * uGlow * (edge * 1.35 + body * body * n * n * 0.4 * uFade) + vec3(0.2, 0.185, 0.18) * (0.15 + 1.35 * uLit) * dust * uDust;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.a = clamp(dust * uDust * 0.6, 0.0, 1.0);
  }`;

/**
 * Pressure fronts that hug the terrain, rebuilt every frame while they live:
 * local blast waves, and the shockwave power-up that sweeps the entire rock.
 * Each is a bright leading edge dragging a skirt of dust.
 */
export class Rings {
  /** where the great shockwave throws up its dust; optional */
  dust: Particles | null = null;
  /** dust puffs per metre of front per second */
  dustRate = 4.5;
  private items: Ring[] = [];
  private time: THREE.IUniform<number> = { value: 0 };
  private grain: THREE.IUniform<THREE.Texture | null> = { value: null };

  constructor(parent: THREE.Object3D, count: number) {
    const S = SEGMENTS + 1;
    const index: number[] = [];
    const at: number[] = [];
    for (let i = 0; i < S; i++) {
      for (let k = 0; k < ROWS; k++) {
        at.push(i / SEGMENTS, k / (ROWS - 1));
        if (i === SEGMENTS || k === ROWS - 1) continue;
        const a = i * ROWS + k, b = a + ROWS;
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    for (let i = 0; i < count; i++) {
      const geo = new THREE.BufferGeometry();
      const pos = new THREE.BufferAttribute(new Float32Array(S * ROWS * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aPos', pos);
      geo.setAttribute('aAt', new THREE.Float32BufferAttribute(at, 2));
      geo.setIndex(index);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uNoise: this.grain, uTime: this.time, uColor: { value: new THREE.Color() }, uFade: { value: 1 }, uTurns: { value: 4 }, uDust: { value: 1 }, uGlow: { value: 1 }, uLit: daylight.uniforms.rim },
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      parent.add(mesh);
      this.items.push({ mesh, pos, n: new THREE.Vector3(), u: new THREE.Vector3(), v: new THREE.Vector3(), angle: 0, maxAngle: 0, rate: 0, great: false, dustDebt: 0, active: false });
    }
  }

  /** `radius` and `speed` are metres along the surface. */
  spawn(n: THREE.Vector3, radius: number, speed: number, color: THREE.ColorRepresentation, boost = 1.5): void {
    this.grain.value ??= grainTexture();
    const it = this.items.find((r) => !r.active) ?? this.items[0];
    it.n.copy(n);
    anyTangent(n, it.u);
    it.v.crossVectors(n, it.u);
    it.angle = 0.02;
    it.maxAngle = Math.min(Math.PI, radius / R);
    it.rate = speed / R;
    it.great = it.maxAngle > 2;
    it.dustDebt = 0;
    it.active = true;
    it.mesh.visible = true;
    const u = it.mesh.material.uniforms;
    u.uColor.value.set(color).multiplyScalar(boost);
    u.uFade.value = 1;
    u.uDust.value = it.great ? 0.8 : 0.9;
    u.uGlow.value = it.great ? 0.8 : 0.12;
    // Whole repeats, or the noise would show a seam.
    u.uTurns.value = it.great ? 9 : Math.max(2, Math.round(radius * 0.8));
    this.shape(it);
  }

  private shape(it: Ring): void {
    const size = crestSize(it.angle, it.great);
    const arr = it.pos.array as Float32Array;
    let o = 0;
    for (let i = 0; i <= SEGMENTS; i++) {
      const t = (i / SEGMENTS) * Math.PI * 2;
      _t.copy(it.u).multiplyScalar(Math.cos(t)).addScaledVector(it.v, Math.sin(t));
      for (const [along, up] of PROFILE) {
        const a = Math.min(Math.PI, Math.max(0, it.angle + (along * size) / R));
        _v.copy(it.n).multiplyScalar(Math.cos(a)).addScaledVector(_t, Math.sin(a));
        _v.multiplyScalar(surfaceRadius(_v) + 0.12 + up * size);
        arr[o++] = _v.x; arr[o++] = _v.y; arr[o++] = _v.z;
      }
    }
    it.pos.needsUpdate = true;
  }

  private throwDust(it: Ring, dt: number): void {
    const round = 2 * Math.PI * R * Math.sin(it.angle);
    it.dustDebt = Math.min(40, it.dustDebt + round * this.dustRate * dt);
    for (; it.dustDebt >= 1; it.dustDebt--) {
      const t = Math.random() * Math.PI * 2;
      _t.copy(it.u).multiplyScalar(Math.cos(t)).addScaledVector(it.v, Math.sin(t));
      _v.copy(it.n).multiplyScalar(Math.cos(it.angle)).addScaledVector(_t, Math.sin(it.angle));
      _w.copy(_t).multiplyScalar(Math.cos(it.angle)).addScaledVector(it.n, -Math.sin(it.angle)).multiplyScalar(5 + Math.random() * 6).addScaledVector(_v, 1.2 + Math.random() * 1.6);
      const stone = Math.random() < 0.25;
      _v.multiplyScalar(surfaceRadius(_v) + 0.2);
      if (stone) this.dust!.spawn(_v, _w.multiplyScalar(0.8), 0.2, 0.18, 0.17, 0.08 + Math.random() * 0.12, 0.9, 11, 0.4, 0, P.Debris);
      else this.dust!.spawn(_v, _w, 0.38, 0.37, 0.4, 0.8 + Math.random() * 0.5, 0.7 + Math.random() * 0.6, 0, 3, 1.8, P.Dust, 0.55);
    }
  }

  update(dt: number): void {
    this.time.value += dt;
    for (const it of this.items) {
      if (!it.active) continue;
      it.angle += it.rate * dt;
      if (it.angle >= it.maxAngle) {
        it.active = false;
        it.mesh.visible = false;
        continue;
      }
      this.shape(it);
      it.mesh.material.uniforms.uFade.value = Math.min(1, (1 - it.angle / it.maxAngle) * (it.great ? 3 : 1.8));
      if (it.great && this.dust) this.throwDust(it, dt);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.mesh.visible = false;
    }
  }
}
