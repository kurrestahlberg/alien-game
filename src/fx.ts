import * as THREE from 'three';
import { R } from './config';
import { anyTangent, randomUnit, rotateTangent, surfaceRadius } from './sphere';
import { MAX_HEIGHT, heightAt } from './terrain';
import { splatTexture } from './models';

const _v = new THREE.Vector3();
const _t = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _c = new THREE.Color();

/** Additive point-sprite particles living in the rock's frame, with gravity toward its centre. */
export class Particles {
  readonly max: number;
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private baseSize: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private grow: Float32Array;
  private next = 0;
  private mat: THREE.ShaderMaterial;

  constructor(max: number) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.baseSize = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grow = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
        uniform float uScale; varying vec4 vCol;
        void main() {
          vCol = vec4(aColor, aAlpha);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vCol;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.08, d) * vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
  }

  setScale(pixelHeight: number, fovDeg: number): void {
    this.mat.uniforms.uScale.value = (pixelHeight * 0.5) / Math.tan((fovDeg * Math.PI) / 360);
  }

  spawn(p: THREE.Vector3, v: THREE.Vector3, r: number, g: number, b: number, size: number, life: number, grav = 0, drag = 0, grow = 0): void {
    const i = this.next;
    this.next = (i + 1) % this.max;
    const j = i * 3;
    this.pos[j] = p.x; this.pos[j + 1] = p.y; this.pos[j + 2] = p.z;
    this.vel[j] = v.x; this.vel[j + 1] = v.y; this.vel[j + 2] = v.z;
    this.col[j] = r; this.col[j + 1] = g; this.col[j + 2] = b;
    this.baseSize[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.grav[i] = grav;
    this.drag[i] = drag;
    this.grow[i] = grow;
  }

  update(dt: number): void {
    const { pos, vel, life, max } = this;
    for (let i = 0; i < max; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const j = i * 3;
      if (life[i] <= 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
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
      if (this.grav[i] > 0 && d < R + MAX_HEIGHT && d < R - 0.05 + heightAt(x, y, z)) {
        life[i] = 0;
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const t = life[i] / this.maxLife[i];
      this.alpha[i] = Math.min(1, t * 2);
      this.size[i] = this.baseSize[i] * (1 + this.grow[i] * (1 - t));
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.alpha.fill(0);
    this.size.fill(0);
  }

  /** Radial burst at height `h` above surface point `n`, biased away from the ground. */
  burst(n: THREE.Vector3, h: number, count: number, color: number, speed: number, size: number, life: number, grav = 14, up = 0.6): void {
    _c.set(color);
    const p = _v.copy(n).multiplyScalar(surfaceRadius(n) + h);
    for (let i = 0; i < count; i++) {
      randomUnit(_t);
      _t.addScaledVector(n, up).normalize().multiplyScalar(speed * (0.3 + Math.random() * 0.9));
      const k = 0.7 + Math.random() * 0.8;
      this.spawn(p, _t, _c.r * k * 2, _c.g * k * 2, _c.b * k * 2, size * (0.6 + Math.random() * 0.8), life * (0.5 + Math.random() * 0.8), grav, 1.2);
    }
  }
}

const DECAL_CELLS = 4;
const DECAL_VERTS = (DECAL_CELLS + 1) ** 2;
const DECAL_LIFT = 0.05;

/**
 * Ring buffer of blood / scorch splats. Each splat is a small patch of grid whose
 * vertices are laid on the terrain one by one, so it drapes over hills and rims.
 */
export class Decals {
  readonly mesh: THREE.Mesh;
  /** splats currently on the ground */
  count = 0;
  private next = 0;
  private fwd = new THREE.Vector3();
  private side = new THREE.Vector3();
  private pos: THREE.BufferAttribute;
  private col: THREE.BufferAttribute;

  constructor(readonly max: number) {
    const V = DECAL_VERTS, C = DECAL_CELLS, S = C + 1;
    const uv = new Float32Array(max * V * 2);
    const index = new Uint32Array(max * C * C * 6);
    let k = 0;
    for (let d = 0; d < max; d++) {
      for (let v = 0; v < V; v++) {
        uv[(d * V + v) * 2] = (v % S) / C;
        uv[(d * V + v) * 2 + 1] = Math.floor(v / S) / C;
      }
      for (let y = 0; y < C; y++) {
        for (let x = 0; x < C; x++) {
          const a = d * V + y * S + x;
          index[k++] = a; index[k++] = a + 1; index[k++] = a + S;
          index[k++] = a + 1; index[k++] = a + S + 1; index[k++] = a + S;
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * V * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(max * V * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('color', this.col);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      alphaMap: splatTexture(),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    // Below everything else that is transparent, or splats would paint over pickup labels and beams.
    this.mesh.renderOrder = -1;
  }

  /** `size` is half the splat's width in metres. */
  add(n: THREE.Vector3, size: number, color: number, dim = 1): void {
    anyTangent(n, this.fwd);
    rotateTangent(this.fwd, n, Math.random() * Math.PI * 2);
    this.side.crossVectors(n, this.fwd);
    const d = this.next;
    this.next = (d + 1) % this.max;
    this.count = Math.min(this.max, this.count + 1);
    _c.set(color).multiplyScalar(dim);
    const S = DECAL_CELLS + 1;
    const first = d * DECAL_VERTS;
    for (let v = 0; v < DECAL_VERTS; v++) {
      const a = (((v % S) / DECAL_CELLS) * 2 - 1) * size / R;
      const b = ((Math.floor(v / S) / DECAL_CELLS) * 2 - 1) * size / R;
      _v.copy(n).addScaledVector(this.side, a).addScaledVector(this.fwd, b).normalize();
      _v.multiplyScalar(surfaceRadius(_v) + DECAL_LIFT);
      this.pos.setXYZ(first + v, _v.x, _v.y, _v.z);
      this.col.setXYZ(first + v, _c.r, _c.g, _c.b);
    }
    for (const attr of [this.pos, this.col]) {
      attr.addUpdateRange(first * 3, DECAL_VERTS * 3);
      attr.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, this.count * DECAL_CELLS * DECAL_CELLS * 6);
  }

  clear(): void {
    this.next = 0;
    this.count = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }
}

/** Chunks of alien that fly off, land, and stay where they fall. */
export class Gibs {
  readonly mesh: THREE.InstancedMesh;
  private pos: Float32Array;
  private vel: Float32Array;
  private spin: Float32Array;
  private scale: Float32Array;
  private flying: Uint8Array;
  private next = 0;
  private used = 0;
  private q = new THREE.Quaternion();
  private axis = new THREE.Vector3();
  private s = new THREE.Vector3();

  constructor(readonly max: number) {
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.spin = new Float32Array(max * 5); // axis xyz, angle, rate
    this.scale = new Float32Array(max);
    this.flying = new Uint8Array(max);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.6, flatShading: true });
    this.mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.16), mat, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  spawn(n: THREE.Vector3, h: number, count: number, color: number, speed: number, size = 1): void {
    _c.set(color).multiplyScalar(0.9);
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (i + 1) % this.max;
      this.used = Math.min(this.max, this.used + 1);
      const j = i * 3;
      _v.copy(n).multiplyScalar(surfaceRadius(n) + h);
      this.pos[j] = _v.x; this.pos[j + 1] = _v.y; this.pos[j + 2] = _v.z;
      randomUnit(_t).addScaledVector(n, 0.9).normalize().multiplyScalar(speed * (0.4 + Math.random()));
      this.vel[j] = _t.x; this.vel[j + 1] = _t.y; this.vel[j + 2] = _t.z;
      randomUnit(_t);
      const s5 = i * 5;
      this.spin[s5] = _t.x; this.spin[s5 + 1] = _t.y; this.spin[s5 + 2] = _t.z;
      this.spin[s5 + 3] = Math.random() * 6;
      this.spin[s5 + 4] = 6 + Math.random() * 10;
      this.scale[i] = size * (0.6 + Math.random() * 0.9);
      this.flying[i] = 1;
      this.mesh.setColorAt(i, _c);
      this.write(i);
    }
    this.mesh.count = this.used;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private write(i: number): void {
    const j = i * 3, s5 = i * 5;
    this.axis.set(this.spin[s5], this.spin[s5 + 1], this.spin[s5 + 2]);
    this.q.setFromAxisAngle(this.axis, this.spin[s5 + 3]);
    _v.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]);
    _m.compose(_v, this.q, this.s.setScalar(this.scale[i]));
    this.mesh.setMatrixAt(i, _m);
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.used; i++) {
      if (!this.flying[i]) continue;
      dirty = true;
      const j = i * 3;
      let x = this.pos[j], y = this.pos[j + 1], z = this.pos[j + 2];
      const d = Math.hypot(x, y, z);
      const g = 20 * dt;
      this.vel[j] -= (x / d) * g; this.vel[j + 1] -= (y / d) * g; this.vel[j + 2] -= (z / d) * g;
      x += this.vel[j] * dt; y += this.vel[j + 1] * dt; z += this.vel[j + 2] * dt;
      const d2 = Math.hypot(x, y, z);
      const ground = d2 < R + MAX_HEIGHT + 0.06 ? R + 0.06 + heightAt(x, y, z) : 0;
      if (d2 <= ground) {
        const k = ground / d2;
        x *= k; y *= k; z *= k;
        this.flying[i] = 0;
      }
      this.pos[j] = x; this.pos[j + 1] = y; this.pos[j + 2] = z;
      this.spin[i * 5 + 3] += this.spin[i * 5 + 4] * dt;
      this.write(i);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    this.used = 0;
    this.next = 0;
    this.mesh.count = 0;
    this.flying.fill(0);
  }
}

/** A few short-lived point lights shared by all explosions. */
export class FlashLights {
  readonly lights: THREE.PointLight[] = [];
  private life: number[] = [];
  private peak: number[] = [];
  private next = 0;

  constructor(parent: THREE.Object3D, count: number) {
    for (let i = 0; i < count; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 26, 1.6);
      parent.add(l);
      this.lights.push(l);
      this.life.push(0);
      this.peak.push(0);
    }
  }

  flash(n: THREE.Vector3, h: number, color: number, intensity: number): void {
    if (!this.lights.length) return;
    const i = this.next;
    this.next = (i + 1) % this.lights.length;
    const l = this.lights[i];
    l.position.copy(n).multiplyScalar(surfaceRadius(n) + h);
    l.color.set(color);
    this.peak[i] = intensity;
    this.life[i] = 1;
  }

  update(dt: number): void {
    for (let i = 0; i < this.lights.length; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] = Math.max(0, this.life[i] - dt * 3.2);
      this.lights[i].intensity = this.peak[i] * this.life[i] * this.life[i];
    }
  }
}

const RING_SEGMENTS = 144;

interface Ring {
  mesh: THREE.Mesh;
  pos: THREE.BufferAttribute;
  n: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  angle: number;
  maxAngle: number;
  rate: number;
  active: boolean;
}

/**
 * Expanding rings that follow the terrain, rebuilt every frame while they live.
 * Used both for local blast waves and for the shockwave power-up, whose ring
 * sweeps the entire rock. The cross-section is a wedge: broad on the ground so
 * it reads from above, with a crest so it still shows on the horizon.
 */
export class Rings {
  private items: Ring[] = [];

  constructor(parent: THREE.Object3D, count: number) {
    const S = RING_SEGMENTS;
    const index: number[] = [];
    for (let i = 0; i < S; i++) {
      const a = i * 3, b = ((i + 1) % S) * 3;
      for (let k = 0; k < 2; k++) index.push(a + k, b + k, a + k + 1, b + k, b + k + 1, a + k + 1);
    }
    for (let i = 0; i < count; i++) {
      const geo = new THREE.BufferGeometry();
      const pos = new THREE.BufferAttribute(new Float32Array(S * 9), 3).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', pos);
      geo.setIndex(index);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      parent.add(mesh);
      this.items.push({ mesh, pos, n: new THREE.Vector3(), u: new THREE.Vector3(), v: new THREE.Vector3(), angle: 0, maxAngle: 0, rate: 0, active: false });
    }
  }

  /** `radius` and `speed` are metres along the surface. */
  spawn(n: THREE.Vector3, radius: number, speed: number, color: THREE.ColorRepresentation, boost = 1.5): void {
    const it = this.items.find((r) => !r.active) ?? this.items[0];
    it.n.copy(n);
    anyTangent(n, it.u);
    it.v.crossVectors(n, it.u);
    it.angle = 0.02;
    it.maxAngle = Math.min(Math.PI, radius / R);
    it.rate = speed / R;
    it.active = true;
    it.mesh.visible = true;
    (it.mesh.material as THREE.MeshBasicMaterial).color.set(color).multiplyScalar(boost);
    this.shape(it);
  }

  private shape(it: Ring): void {
    // Grows with the circle, so blasts stay delicate and the shockwave is a wall.
    const size = 0.1 + 0.34 * Math.sin(it.angle);
    const arr = it.pos.array as Float32Array;
    let o = 0;
    for (let i = 0; i < RING_SEGMENTS; i++) {
      const t = (i / RING_SEGMENTS) * Math.PI * 2;
      _t.copy(it.u).multiplyScalar(Math.cos(t)).addScaledVector(it.v, Math.sin(t));
      for (let k = -1; k <= 1; k++) {
        const a = Math.max(0, it.angle + (k * size) / R);
        _v.copy(it.n).multiplyScalar(Math.cos(a)).addScaledVector(_t, Math.sin(a));
        _v.multiplyScalar(surfaceRadius(_v) + 0.15 + (k ? 0 : size * 2.2));
        arr[o++] = _v.x; arr[o++] = _v.y; arr[o++] = _v.z;
      }
    }
    it.pos.needsUpdate = true;
  }

  update(dt: number): void {
    for (const it of this.items) {
      if (!it.active) continue;
      it.angle += it.rate * dt;
      if (it.angle >= it.maxAngle) {
        it.active = false;
        it.mesh.visible = false;
        continue;
      }
      this.shape(it);
      (it.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, (1 - it.angle / it.maxAngle) * 2.5);
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
      it.mesh.visible = false;
    }
  }
}
