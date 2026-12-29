import * as THREE from 'three';
import { R } from './config';
import { anyTangent, randomUnit, rotateTangent, surfaceMatrix } from './sphere';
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
      if (this.grav[i] > 0 && d < R - 0.05) {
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
    const p = _v.copy(n).multiplyScalar(R + h);
    for (let i = 0; i < count; i++) {
      randomUnit(_t);
      _t.addScaledVector(n, up).normalize().multiplyScalar(speed * (0.3 + Math.random() * 0.9));
      const k = 0.7 + Math.random() * 0.8;
      this.spawn(p, _t, _c.r * k * 2, _c.g * k * 2, _c.b * k * 2, size * (0.6 + Math.random() * 0.8), life * (0.5 + Math.random() * 0.8), grav, 1.2);
    }
  }
}

/** Ring buffer of blood / scorch splats lying flat on the rock. */
export class Decals {
  readonly mesh: THREE.InstancedMesh;
  private next = 0;
  private used = 0;
  private fwd = new THREE.Vector3();

  constructor(readonly max: number) {
    const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      alphaMap: splatTexture(),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  add(n: THREE.Vector3, size: number, color: number, dim = 1): void {
    anyTangent(n, this.fwd);
    rotateTangent(this.fwd, n, Math.random() * Math.PI * 2);
    surfaceMatrix(_m, n, this.fwd, 0.03, size);
    const i = this.next;
    this.next = (i + 1) % this.max;
    this.used = Math.min(this.max, this.used + 1);
    this.mesh.count = this.used;
    this.mesh.setMatrixAt(i, _m);
    _c.set(color).multiplyScalar(dim);
    this.mesh.setColorAt(i, _c);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.next = 0;
    this.used = 0;
    this.mesh.count = 0;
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
      _v.copy(n).multiplyScalar(R + h);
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
      if (d2 <= R + 0.06) {
        const k = (R + 0.06) / d2;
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
    l.position.copy(n).multiplyScalar(R + h);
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

/**
 * Expanding rings hugging the surface. Used both for local blast waves and
 * for the shockwave power-up, whose ring sweeps the entire rock.
 */
export class Rings {
  private items: { mesh: THREE.Mesh; n: THREE.Vector3; angle: number; maxAngle: number; rate: number; active: boolean }[] = [];
  private up = new THREE.Vector3(0, 1, 0);

  constructor(parent: THREE.Object3D, count: number) {
    const geo = new THREE.TorusGeometry(1, 0.012, 5, 72).rotateX(Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      parent.add(mesh);
      this.items.push({ mesh, n: new THREE.Vector3(), angle: 0, maxAngle: 0, rate: 0, active: false });
    }
  }

  /** `radius` and `speed` are metres along the surface. */
  spawn(n: THREE.Vector3, radius: number, speed: number, color: THREE.ColorRepresentation, boost = 1.5): void {
    const it = this.items.find((r) => !r.active) ?? this.items[0];
    it.n.copy(n);
    it.angle = 0.02;
    it.maxAngle = Math.min(Math.PI, radius / R);
    it.rate = speed / R;
    it.active = true;
    it.mesh.visible = true;
    (it.mesh.material as THREE.MeshBasicMaterial).color.set(color).multiplyScalar(boost);
    it.mesh.quaternion.setFromUnitVectors(this.up, n);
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
      const rr = (R + 0.35) * Math.sin(it.angle);
      const thick = 6 + 26 * Math.sin(it.angle);
      it.mesh.scale.set(rr, rr * 0 + thick, rr);
      it.mesh.position.copy(it.n).multiplyScalar((R + 0.35) * Math.cos(it.angle));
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
