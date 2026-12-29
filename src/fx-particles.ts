import * as THREE from 'three';
import { R } from './config';
import { daylight } from './daylight';
import { PARTICLE_GRID, SPRITE, bloodTone, particleAtlas } from './fx-textures';
import { anyTangent, randomUnit, rotateTangent, surfaceRadius } from './sphere';
import { MAX_HEIGHT, heightAt } from './terrain';

const _p = new THREE.Vector3();
const _t = new THREE.Vector3();
const _u = new THREE.Vector3();
const _c = new THREE.Color();

/** What a particle is made of; decides sprite, shading and how it ages. */
export enum P {
  /** soft point of light */
  Glow,
  /** hot metal: a streak along its velocity that bounces off the ground */
  Spark,
  /** licking flame: burns out before it can turn to smoke */
  Flame,
  /** explosion: a ball of fire that cools into dark smoke */
  Fireball,
  Smoke,
  Dust,
  /** droplets of fluid */
  Blood,
  /** the fine spray that hangs where blood was shed */
  Mist,
  /** glowing speck carried by hot air */
  Ember,
  /** star-shaped flash */
  Flare,
  /** chip of rock */
  Debris,
}

interface Look {
  sprite: readonly [first: number, variants: number];
  /** 1 = lit by the scene's lights, 0 = shines by itself */
  lit: number;
  /** how much of the background the densest part hides */
  opacity: number;
  /** seconds of travel shown as motion blur */
  stretch: number;
  /** random rotation rate, rad/s */
  spin: number;
  /** speed kept along the ground normal after an impact; 0 = dies there */
  bounce: number;
  /** fraction of the life spent fading in */
  fadeIn: number;
}

const look = (sprite: readonly [number, number], lit: number, opacity: number, stretch = 0, spin = 0, bounce = 0, fadeIn = 0): Look => ({ sprite, lit, opacity, stretch, spin, bounce, fadeIn });

const LOOKS: Record<P, Look> = {
  [P.Glow]: look(SPRITE.glow, 0, 0),
  [P.Spark]: look(SPRITE.streak, 0, 0, 0.035, 0, 0.35),
  [P.Flame]: look(SPRITE.puff, 1, 0.9, 0.02, 3, 0, 0.12),
  [P.Fireball]: look(SPRITE.puff, 1, 0.85, 0, 1.1, 0, 0.03),
  [P.Smoke]: look(SPRITE.puff, 1, 0.8, 0, 0.5, 0, 0.4),
  [P.Dust]: look(SPRITE.dust, 1, 0.75, 0, 0.6, 0, 0.08),
  [P.Blood]: look(SPRITE.drops, 1, 1, 0.03, 0),
  [P.Mist]: look(SPRITE.mist, 1, 0.8, 0, 1, 0, 0.05),
  [P.Ember]: look(SPRITE.glow, 0, 0, 0.02),
  [P.Flare]: look(SPRITE.flare, 0, 0),
  [P.Debris]: look(SPRITE.chip, 1, 1, 0, 12, 0.3),
};

/**
 * Kind for callers that only give a colour (linear) and gravity: dull colours
 * are dust, rising warm ones flames, falling ones sparks, the rest glow.
 */
export function inferKind(r: number, g: number, b: number, grav: number): P {
  if (Math.max(r, g, b) < 0.25) return P.Dust;
  if (grav < 0 && r > 2 * b) return P.Flame;
  return grav >= 8 ? P.Spark : P.Glow;
}

/** Temperature of burning gas, 0..1, at age `u` (0..1). */
export function heatAt(kind: P, u: number): number {
  if (kind === P.Flame) return 1.05 * (1 - u) ** 0.8;
  if (kind === P.Fireball) return Math.max(0, 1 - u * 1.9) ** 1.1 * 1.1;
  return 0;
}

/** Floats per instance: position+size, velocity+rotation, colour+alpha, cell+heat+opacity+mode. */
const STRIDE = 16;
const EMISSIVE = 10;

const vertexShader = /* glsl */ `
  attribute vec4 iPos; attribute vec4 iVel; attribute vec4 iCol; attribute vec4 iFx;
  uniform float uFloor;
  varying vec2 vUv; varying vec4 vCol; varying vec3 vFx;
  varying vec3 vAmb; varying vec3 vKey; varying vec3 vKeyDir;

  struct DirectionalLight { vec3 direction; vec3 color; };
  struct PointLight { vec3 position; vec3 color; float distance; float decay; };
  struct SpotLight { vec3 position; vec3 direction; vec3 color; float distance; float decay; float coneCos; float penumbraCos; };
  struct HemisphereLight { vec3 direction; vec3 skyColor; vec3 groundColor; };
  uniform vec3 ambientLightColor;
  #if NUM_DIR_LIGHTS > 0
    uniform DirectionalLight directionalLights[NUM_DIR_LIGHTS];
  #endif
  #if NUM_POINT_LIGHTS > 0
    uniform PointLight pointLights[NUM_POINT_LIGHTS];
  #endif
  #if NUM_SPOT_LIGHTS > 0
    uniform SpotLight spotLights[NUM_SPOT_LIGHTS];
  #endif
  #if NUM_HEMI_LIGHTS > 0
    uniform HemisphereLight hemisphereLights[NUM_HEMI_LIGHTS];
  #endif

  float falloff(float d, float cut, float decay) {
    float f = 1.0 / max(pow(d, decay), 0.6);
    if (cut > 0.0) { float q = d / cut; q *= q; f *= pow(clamp(1.0 - q * q, 0.0, 1.0), 2.0); }
    return f;
  }

  void main() {
    vec4 mv = modelViewMatrix * vec4(iPos.xyz, 1.0);
    vec3 vel = mat3(modelViewMatrix) * iVel.xyz;
    float emissive = step(${(EMISSIVE / 2).toFixed(1)}, iFx.w);
    float blur = iFx.w - emissive * ${EMISSIVE.toFixed(1)};
    float size = iPos.w;

    // Rotated square, or a streak along the velocity as the camera sees it.
    float s = sin(iVel.w), c = cos(iVel.w);
    vec2 ax = vec2(c, s), ay = vec2(-s, c);
    float len = size;
    float sp = length(vel.xy);
    if (blur > 0.0 && sp > 0.01) {
      ay = vel.xy / sp;
      ax = vec2(ay.y, -ay.x);
      len = size + sp * blur;
    }
    vec2 q = position.xy;
    mv.xy += (ax * q.x * size + ay * q.y * len) * 0.5;
    gl_Position = projectionMatrix * mv;
    // Compare depth as if the sprite bulged toward the camera: ground just behind a puff must not cut a line through it.
    vec4 near = projectionMatrix * vec4(mv.xy, min(mv.z + size * 0.42, -0.12), 1.0);
    gl_Position.z = near.z / near.w * gl_Position.w;

    vec2 cell = vec2(mod(iFx.x, ${PARTICLE_GRID.toFixed(1)}), floor(iFx.x / ${PARTICLE_GRID.toFixed(1)}));
    vUv = (cell + q * 0.5 + 0.5) / ${PARTICLE_GRID.toFixed(1)};
    vCol = iCol;
    vFx = vec3(iFx.y, iFx.z, emissive);

    vAmb = vec3(0.0); vKey = vec3(0.0); vKeyDir = vec3(0.0, 0.0, 1.0);
    if (emissive < 0.5) {
      vec3 centre = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 at = (modelViewMatrix * vec4(iPos.xyz, 1.0)).xyz;
      vec3 up = normalize(at - centre);
      vAmb = ambientLightColor * 0.32 + vec3(uFloor) * vec3(0.75, 0.85, 1.1);
      #if NUM_HEMI_LIGHTS > 0
        for (int i = 0; i < NUM_HEMI_LIGHTS; i++) {
          vAmb += 0.32 * mix(hemisphereLights[i].groundColor, hemisphereLights[i].skyColor, 0.65);
        }
      #endif
      #if NUM_DIR_LIGHTS > 0
        for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
          // The rock itself casts the night.
          vec3 l = directionalLights[i].color * smoothstep(-0.12, 0.25, dot(up, directionalLights[i].direction)) * 0.32;
          if (dot(l, l) > dot(vKey, vKey)) { vAmb += vKey * 0.5; vKey = l; vKeyDir = directionalLights[i].direction; }
          else vAmb += l * 0.5;
        }
      #endif
      #if NUM_POINT_LIGHTS > 0
        for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
          vAmb += pointLights[i].color * falloff(distance(pointLights[i].position, at), pointLights[i].distance, pointLights[i].decay) * 0.16;
        }
      #endif
      #if NUM_SPOT_LIGHTS > 0
        for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
          vec3 l = spotLights[i].position - at;
          float d = length(l);
          vec3 lit = spotLights[i].color * falloff(d, spotLights[i].distance, spotLights[i].decay)
            * smoothstep(spotLights[i].coneCos, spotLights[i].penumbraCos, dot(l / d, spotLights[i].direction)) * 0.09;
          vAmb += lit;
        }
      #endif
    }
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uAtlas;
  varying vec2 vUv; varying vec4 vCol; varying vec3 vFx;
  varying vec3 vAmb; varying vec3 vKey; varying vec3 vKeyDir;

  void main() {
    vec4 s = texture2D(uAtlas, vUv);
    float heat = vFx.x, opacity = vFx.y;
    // Puffs dissolve from their thin edges inward instead of dimming all over.
    float worn = (1.0 - vCol.a) * 0.4 * step(vFx.z, 0.5);
    float cover = clamp((s.a - worn) / (1.0 - worn), 0.0, 1.0) * vCol.a;
    if (cover < 0.004) discard;

    vec3 col = vCol.rgb;
    if (vFx.z < 0.5) {
      vec3 n = vec3(s.xy * 2.0 - 1.0, 0.0);
      n.z = sqrt(max(0.05, 1.0 - dot(n.xy, n.xy)));
      float wrap = max(0.0, (dot(n, vKeyDir) + 0.45) / 1.45);
      vec3 light = vAmb * (0.72 + 0.4 * n.y + 0.15 * n.z) + vKey * wrap * 1.5;
      col *= light;
      // Fluids carry a highlight; only they have opacity 1.
      float gloss = step(0.99, opacity) * pow(max(0.0, dot(n, normalize(vec3(-0.35, 0.6, 0.72)))), 22.0);
      col += (vAmb + vKey) * gloss * 0.5;
    }
    float glow = 0.0;
    if (heat > 0.0) {
      // Black-body ramp: dull red, orange, yellow-white where it is densest.
      float t = heat * (0.3 + 0.95 * s.b);
      vec3 fire = vec3(3.0 * pow(t, 1.6), 1.45 * pow(t, 3.0), 0.55 * pow(t, 6.0));
      glow = min(1.0, t * 1.6);
      col = col * (1.0 - glow) + fire;
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Premultiplied: one blend equation draws light (alpha 0) and smoke (alpha 1) in the same batch.
    gl_FragColor = vec4(gl_FragColor.rgb * cover, cover * opacity * (1.0 - 0.3 * glow));
  }`;

/**
 * Every short-lived bit of light, gas, fluid and grit, simulated on the CPU in
 * the rock's frame and drawn as one batch of camera-facing instanced quads.
 */
export class Particles {
  readonly max: number;
  /** The batch to add to the scene. */
  readonly points: THREE.Mesh;
  /** Simulation state by slot; slots are recycled oldest first. */
  readonly pos: Float32Array;
  readonly alpha: Float32Array;
  readonly size: Float32Array;
  /** live particles after the last update */
  live = 0;
  private vel: Float32Array;
  private col: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private baseSize: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private grow: Float32Array;
  private rot: Float32Array;
  private spin: Float32Array;
  private strength: Float32Array;
  private kind: Uint8Array;
  private cell: Uint8Array;
  private next = 0;
  private data: Float32Array;
  private buffer: THREE.InstancedInterleavedBuffer;
  private geo = new THREE.InstancedBufferGeometry();
  private mat: THREE.ShaderMaterial;

  constructor(max: number) {
    this.max = max;
    const f = (k = 1) => new Float32Array(max * k);
    this.pos = f(3);
    this.vel = f(3);
    this.col = f(3);
    this.size = f();
    this.alpha = f();
    this.life = f();
    this.maxLife = f().fill(1);
    this.baseSize = f();
    this.grav = f();
    this.drag = f();
    this.grow = f();
    this.rot = f();
    this.spin = f();
    this.strength = f();
    this.kind = new Uint8Array(max);
    this.cell = new Uint8Array(max);
    this.data = f(STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    ['iPos', 'iVel', 'iCol', 'iFx'].forEach((name, i) => this.geo.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), uAtlas: { value: null }, uFloor: daylight.uniforms.floor },
      vertexShader,
      fragmentShader,
      lights: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.points = new THREE.Mesh(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  /** Smaller atlas for phones. Must run once before the first draw. */
  setQuality(low: boolean): void {
    this.mat.uniforms.uAtlas.value = particleAtlas(low);
  }

  /** Kept for callers that size point sprites; the quads scale by perspective. */
  setScale(_pixelHeight: number, _fovDeg: number): void {}

  /** Colours are linear; values above 1 bloom. `size` is the diameter in metres. Without `kind` it is guessed from colour and gravity. */
  spawn(p: THREE.Vector3, v: THREE.Vector3, r: number, g: number, b: number, size: number, life: number, grav = 0, drag = 0, grow = 0, kind: P = inferKind(r, g, b, grav), strength = 1): void {
    const i = this.next;
    this.next = (i + 1) % this.max;
    const j = i * 3;
    const l = LOOKS[kind];
    this.pos[j] = p.x; this.pos[j + 1] = p.y; this.pos[j + 2] = p.z;
    this.vel[j] = v.x; this.vel[j + 1] = v.y; this.vel[j + 2] = v.z;
    this.col[j] = r; this.col[j + 1] = g; this.col[j + 2] = b;
    this.baseSize[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.grav[i] = grav;
    this.drag[i] = drag;
    this.grow[i] = grow;
    this.strength[i] = strength;
    this.kind[i] = kind;
    const roll = Math.random();
    this.cell[i] = l.sprite[0] + Math.floor(roll * l.sprite[1]);
    this.rot[i] = roll * 97;
    this.spin[i] = l.spin * (((roll * 53) % 1) * 2 - 1);
  }

  private kill(i: number): void {
    this.life[i] = this.alpha[i] = this.size[i] = 0;
  }

  update(dt: number): void {
    const { pos, vel, life, max } = this;
    let n = 0;
    for (let i = 0; i < max; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) {
        this.kill(i);
        continue;
      }
      const j = i * 3;
      let x = pos[j], y = pos[j + 1], z = pos[j + 2];
      const d = Math.hypot(x, y, z) || 1;
      const g = this.grav[i] * dt;
      if (g !== 0) {
        vel[j] -= (x / d) * g; vel[j + 1] -= (y / d) * g; vel[j + 2] -= (z / d) * g;
      }
      const k = Math.max(0, 1 - this.drag[i] * dt);
      vel[j] *= k; vel[j + 1] *= k; vel[j + 2] *= k;
      x += vel[j] * dt; y += vel[j + 1] * dt; z += vel[j + 2] * dt;
      pos[j] = x; pos[j + 1] = y; pos[j + 2] = z;
      const l = LOOKS[this.kind[i] as P];
      if (this.grav[i] > 0 && d < R + MAX_HEIGHT && d < R - 0.05 + heightAt(x, y, z)) {
        const down = -(vel[j] * x + vel[j + 1] * y + vel[j + 2] * z) / d;
        if (l.bounce === 0 || down < 0.8) {
          this.kill(i);
          continue;
        }
        // Bounce off the ground, treated as level, losing speed in every direction.
        const b = (down * (1 + l.bounce)) / d;
        const up = (R + heightAt(x, y, z)) / d;
        vel[j] = (vel[j] + x * b) * 0.65; vel[j + 1] = (vel[j + 1] + y * b) * 0.65; vel[j + 2] = (vel[j + 2] + z * b) * 0.65;
        pos[j] = x * up; pos[j + 1] = y * up; pos[j + 2] = z * up;
      }
      const t = life[i] / this.maxLife[i];
      const fade = l.fadeIn > 0 ? Math.min(1, (1 - t) / l.fadeIn) : 1;
      this.alpha[i] = Math.min(1, t * 2) * fade * this.strength[i];
      this.size[i] = this.baseSize[i] * (1 + this.grow[i] * (1 - t));
      this.rot[i] += this.spin[i] * dt;
      this.write(n++, i, l, 1 - t);
    }
    this.live = n;
    this.commit();
  }

  /** Copy slot `i` to instance `n`. Only the living are packed, uploaded and drawn. */
  private write(n: number, i: number, l: Look, age: number): void {
    const { data, pos, vel, col } = this;
    const j = i * 3;
    const o = n * STRIDE;
    const kind = this.kind[i] as P;
    data[o] = pos[j]; data[o + 1] = pos[j + 1]; data[o + 2] = pos[j + 2];
    data[o + 3] = this.size[i];
    data[o + 4] = vel[j]; data[o + 5] = vel[j + 1]; data[o + 6] = vel[j + 2];
    data[o + 7] = this.rot[i];
    const flicker = kind === P.Ember ? 0.6 + 0.4 * Math.sin(age * 40 + i) : 1;
    data[o + 8] = col[j] * flicker; data[o + 9] = col[j + 1] * flicker; data[o + 10] = col[j + 2] * flicker;
    data[o + 11] = this.alpha[i];
    data[o + 12] = this.cell[i];
    data[o + 13] = heatAt(kind, age);
    data[o + 14] = l.opacity;
    data[o + 15] = l.stretch + (l.lit ? 0 : EMISSIVE);
  }

  private commit(): void {
    this.geo.instanceCount = this.live;
    this.points.visible = this.live > 0;
    if (!this.live) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.live * STRIDE);
    this.buffer.needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.size.fill(0);
    this.live = 0;
    this.commit();
  }

  /** Radial burst at height `h` above surface point `n`, biased away from the ground. */
  burst(n: THREE.Vector3, h: number, count: number, color: number, speed: number, size: number, life: number, grav = 14, up = 0.6, kind?: P): void {
    _c.set(color);
    const what = kind ?? inferKind(_c.r, _c.g, _c.b, grav);
    const { r, g, b } = _c;
    const p = _p.copy(n).multiplyScalar(surfaceRadius(n) + h);
    for (let i = 0; i < count; i++) {
      randomUnit(_t);
      _t.addScaledVector(n, up).normalize().multiplyScalar(speed * (0.3 + Math.random() * 0.9));
      const k = 0.7 + Math.random() * 0.8;
      const s = size * (0.6 + Math.random() * 0.8);
      const t = life * (0.5 + Math.random() * 0.8);
      if (what === P.Dust) {
        // Thrown earth: mostly billowing dust, some of it stones.
        if (i % 3 === 2) this.spawn(p, _t.multiplyScalar(1.3), r * k * 2, g * k * 2, b * k * 2, s * 0.4, t * 1.6, 14, 0.3, 0, P.Debris);
        else this.spawn(p, _t.multiplyScalar(0.7), r * k * 3, g * k * 3, b * k * 3, s * 2.6, t * 2, 0.6, 2.4, 1.2, P.Dust, 0.6);
      } else if (what === P.Spark) this.spawn(p, _t, r * k * 4, g * k * 4, b * k * 4, Math.max(0.05, s * 0.45), t, grav, 1.2, 0, P.Spark);
      else this.spawn(p, _t, r * k * 2, g * k * 2, b * k * 2, s, t, grav, 1.2, 0, what);
    }
  }

  /** Fluid torn out of a body: droplets on ballistic paths and a short-lived mist. `dir` is the way the hit was going. */
  blood(n: THREE.Vector3, h: number, count: number, color: number, speed: number, size: number, dir?: THREE.Vector3): void {
    bloodTone(_c.set(color));
    const { r, g, b } = _c;
    const p = _p.copy(n).multiplyScalar(surfaceRadius(n) + h);
    for (let i = 0; i < count; i++) {
      randomUnit(_t).addScaledVector(n, 0.75);
      if (dir) _t.addScaledVector(dir, 1.1);
      const k = 0.55 + Math.random() * 0.5;
      if (i % 4 === 0) {
        _t.normalize().multiplyScalar(speed * (0.15 + Math.random() * 0.35));
        this.spawn(p, _t, r * k, g * k, b * k, size * (2 + Math.random() * 1.6), 0.35 + Math.random() * 0.35, 3, 3, 1.4, P.Mist, 0.32);
      } else {
        _t.normalize().multiplyScalar(speed * (0.35 + Math.random() ** 2 * 1.3));
        this.spawn(p, _t, r * k, g * k, b * k, size * (0.35 + Math.random() ** 2 * 0.95), 0.7 + Math.random() * 0.6, 15, 0.5, 0, P.Blood);
      }
    }
  }

  /** Bright flash at a muzzle or impact, with a wisp of smoke. `v` carries the smoke along. */
  muzzle(at: THREE.Vector3, v: THREE.Vector3, r: number, g: number, b: number, size: number, smoke: number): void {
    _t.set(0, 0, 0);
    this.spawn(at, _t, r * 1.3, g * 1.3, b * 1.3, size, 0.07, 0, 0, 0.5, P.Flare);
    if (Math.random() < smoke) this.spawn(at, v, 0.5, 0.5, 0.52, size * 0.35, 0.5 + Math.random() * 0.3, -0.8, 3.5, 3.5, P.Smoke, 0.3);
  }

  /** Fuel burning in a jet: turbulent flame that ends in thin smoke. */
  jet(at: THREE.Vector3, v: THREE.Vector3, life: number): void {
    const k = Math.random();
    this.spawn(at, v, 0.09, 0.08, 0.08, 0.3 + k * 0.16, life * (0.8 + k * 0.45), -1.5, 0.9, 4.2, P.Flame, 0.85);
    if (k < 0.1) this.spawn(at, _u.copy(v).multiplyScalar(0.8), 0.13, 0.12, 0.12, 0.5, life * 2.6, -2.5, 1.6, 4, P.Smoke, 0.35);
    else if (k > 0.86) this.spawn(at, _u.copy(v).multiplyScalar(0.7 + k * 0.4), 5, 1.7, 0.3, 0.07, life * 1.8, -1, 0.9, 0, P.Ember);
  }

  /** Fireball, sparks, stones, smoke and the ring of dust it kicks up. `k` scales the counts; `small` is for explosive rounds. */
  explosion(n: THREE.Vector3, radius: number, k: number, small: boolean): void {
    const ground = surfaceRadius(n);
    const s = Math.sqrt(radius / 4);
    const at = (h: number) => _p.copy(n).multiplyScalar(ground + h);
    const many = (count: number, f: (i: number) => void) => {
      for (let i = 0, c = Math.max(1, Math.round(count * k)); i < c; i++) f(i);
    };
    this.spawn(at(0.6), _t.set(0, 0, 0), 3, 2.1, 1.2, radius * (small ? 0.9 : 1.25), 0.1, 0, 0, 0.4, P.Flare);
    this.spawn(at(0.6), _t, 0.9, 0.42, 0.14, radius * (small ? 1 : 1.7), 0.16, 0, 0, 0.3, P.Glow);
    many(small ? 3 : 15, () => {
      randomUnit(_t).addScaledVector(n, 0.55).normalize();
      const p = at(0.4).addScaledVector(_t, radius * 0.12);
      const v = radius * (small ? 1 : 1.25) * (0.35 + Math.random());
      this.spawn(p, _t.multiplyScalar(v), 0.1, 0.09, 0.085, radius * (0.22 + Math.random() * 0.16), (small ? 0.4 : 1) * (0.75 + Math.random() * 0.6), -1.6, 3, 1.7, P.Fireball);
    });
    many(small ? 6 : 42, () => {
      randomUnit(_t).addScaledVector(n, 0.6).normalize().multiplyScalar(radius * (1 + Math.random() * 2.6) * (small ? 1.4 : 1));
      const c = 3 + Math.random() * 5;
      this.spawn(at(0.4), _t, c, c * 0.45, c * 0.1, 0.06 + Math.random() * 0.05, 0.4 + Math.random() * 0.9, 12, 0.8, 0, P.Spark);
    });
    if (small) return;
    many(9, () => {
      randomUnit(_t).addScaledVector(n, 0.9).normalize().multiplyScalar(radius * (0.25 + Math.random() * 0.35));
      this.spawn(at(0.8), _t, 0.085, 0.08, 0.08, 1.1 * s, 1.5 + Math.random() * 1.1, -1.1, 1.5, 2, P.Smoke, 0.75);
    });
    many(16, () => {
      randomUnit(_t).addScaledVector(n, 1.2).normalize().multiplyScalar(radius * (0.8 + Math.random() * 1.6));
      this.spawn(at(0.3), _t, 0.2, 0.17, 0.15, (0.08 + Math.random() * 0.16) * s, 1 + Math.random(), 15, 0.2, 0, P.Debris);
    });
    anyTangent(n, _u);
    many(20, (i) => {
      rotateTangent(_u, n, 6.283 / Math.max(1, Math.round(20 * k)) + Math.random() * 0.2);
      _t.copy(_u).multiplyScalar(radius * (1.6 + (i % 3) * 0.5)).addScaledVector(n, 0.5);
      this.spawn(at(0.25), _t, 0.36, 0.32, 0.3, 0.8 * s, 0.8 + Math.random() * 0.7, 0, 3, 2.2, P.Dust, 0.6);
    });
    many(8, () => {
      randomUnit(_t).addScaledVector(n, 1.4).multiplyScalar(0.9 + Math.random());
      this.spawn(at(0.6), _t, 5, 1.6, 0.25, 0.07, 1.4 + Math.random() * 1.2, -0.9, 0.6, 0, P.Ember);
    });
  }
}
