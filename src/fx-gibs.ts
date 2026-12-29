import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { R } from './config';
import { bloodTone, grainTexture } from './fx-textures';
import { anyTangent, randomUnit, rotateTangent, surfaceNormal, surfaceRadius } from './sphere';
import { MAX_HEIGHT, heightAt, noise } from './terrain';

const _v = new THREE.Vector3();
const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _c = new THREE.Color();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _s = new THREE.Vector3();

/** Seconds a landed chunk takes to topple onto its flat side. */
const SETTLE = 0.16;
/** Height of a resting chunk's centre above ground. */
const REST = 0.06;

/**
 * Displace a primitive into something organic and tint it by depth: raised parts
 * keep the kind's colour, folds go dark and raw. +Y is the thin axis of every chunk.
 */
function flesh(g: THREE.BufferGeometry, seed: number, lumps: number, freq: number, raw: number, shape?: (v: THREE.Vector3) => void): THREE.BufferGeometry {
  // Spheres come with split seams; weld them so the relief stays closed and smooth.
  const uv = g.getAttribute('uv');
  const flat = g.clone();
  flat.deleteAttribute('uv');
  flat.deleteAttribute('normal');
  const w = mergeVertices(flat, 1e-4);
  const pos = w.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i);
    const k = noise(_v.x * freq + seed, _v.y * freq + 9, _v.z * freq + 4) - 0.5;
    const fine = noise(_v.x * freq * 1.9 + 3, _v.y * freq * 1.9 + seed, _v.z * freq * 1.9) - 0.5;
    uvs[i * 2] = (_v.x + _v.y * 0.6) * 2.2;
    uvs[i * 2 + 1] = (_v.z - _v.y * 0.5) * 2.2;
    _v.multiplyScalar(1 + lumps * (k * 1.5 + fine * 0.35));
    shape?.(_v);
    pos.setXYZ(i, _v.x, _v.y, _v.z);
    const depth = THREE.MathUtils.clamp(0.6 + k * 1.3 + fine * 0.5, 0.16, 1);
    const red = raw * THREE.MathUtils.clamp(0.5 - k * 2, 0, 1);
    col[i * 3] = depth * (1 + red * 0.5);
    col[i * 3 + 1] = depth * (1 - red * 0.45);
    col[i * 3 + 2] = depth * (1 - red * 0.4);
  }
  w.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (uv) w.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  w.computeVertexNormals();
  return w;
}

/** Torn meat, a strip of gut, a shard of shell, a severed limb and a clot of tissue. */
function buildChunks(): THREE.BufferGeometry[] {
  const lump = flesh(new THREE.IcosahedronGeometry(0.15, 2), 3, 0.75, 9, 1, (v) => v.set(v.x * 1.15, v.y * 0.7, v.z * 0.95));
  const strip = flesh(new THREE.CapsuleGeometry(0.05, 0.34, 3, 7, 7).rotateX(Math.PI / 2), 12, 0.5, 13, 1, (v) => {
    v.x += Math.sin(v.z * 13) * 0.05;
    v.y = v.y * 0.8 + Math.abs(v.z) * 0.12;
  });
  const shard = flesh(new THREE.SphereGeometry(0.24, 12, 4, 0, 6.283, 0, 0.95), 21, 0.12, 6, 0.1, (v) => {
    // A dish of carapace with a broken edge.
    const r = Math.hypot(v.x, v.z), t = Math.atan2(v.z, v.x);
    const cut = 1 - Math.min(1, r / 0.2) * (0.25 + 0.4 * noise(Math.cos(t) * 2.5 + 7, Math.sin(t) * 2.5 + 7, 1));
    v.set(v.x * cut * 1.25, (v.y - 0.2) * 1.2, v.z * cut * 0.85);
  });
  // Close the dish from below, slightly inside, so it has thickness and shows raw flesh.
  const under = shard.clone().scale(0.96, 0.72, 0.96).translate(0, -0.012, 0);
  const idx = under.getIndex()!;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i);
    idx.setX(i, idx.getX(i + 1));
    idx.setX(i + 1, a);
  }
  under.computeVertexNormals();
  const uc = under.getAttribute('color');
  for (let i = 0; i < uc.count; i++) uc.setXYZ(i, uc.getX(i) * 0.7, uc.getY(i) * 0.35, uc.getZ(i) * 0.35);
  const shell = mergeGeometries([shard, under])!;
  const limb = flesh(
    mergeGeometries([
      new THREE.CylinderGeometry(0.052, 0.035, 0.26, 7, 3).rotateX(Math.PI / 2).translate(0, 0, 0.14),
      new THREE.SphereGeometry(0.062, 7, 5),
      new THREE.CylinderGeometry(0.036, 0.008, 0.24, 7, 3).rotateX(-Math.PI / 2 - 0.9).translate(0, -0.08, -0.08),
    ])!, 33, 0.22, 11, 0.35, (v) => { v.y *= 0.85; });
  const clot = flesh(new THREE.IcosahedronGeometry(0.11, 2), 41, 1.1, 14, 0.8, (v) => v.set(v.x, v.y * 0.55, v.z * 1.3));
  return [lump, shell, strip, limb, clot];
}

/** Chunks of alien that fly off, bounce, land, and stay where they fall. */
export class Gibs {
  /** First shape's batch; the other shapes hang below it, so adding this one adds them all. */
  readonly mesh: THREE.InstancedMesh;
  readonly meshes: THREE.InstancedMesh[] = [];
  /** chunks in the air or on the ground */
  count = 0;
  private mat: THREE.MeshStandardMaterial;
  private pos: Float32Array;
  private vel: Float32Array;
  private spin: Float32Array;
  private rest: Float32Array;
  private scale: Float32Array;
  /** 0 = at rest, 1 = flying, below 1 = toppling over, counting down */
  private motion: Float32Array;
  private next = 0;

  constructor(readonly max: number) {
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.spin = new Float32Array(max * 5); // axis xyz, angle, rate
    this.rest = new Float32Array(max * 4); // orientation once settled
    this.scale = new Float32Array(max);
    this.motion = new Float32Array(max);
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0, normalScale: new THREE.Vector2(0.9, 0.9) });
    const shapes = buildChunks();
    for (const g of shapes) {
      const m = new THREE.InstancedMesh(g, this.mat, Math.ceil(max / shapes.length));
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count * 3), 3);
      m.count = 0;
      m.visible = false;
      m.frustumCulled = false;
      // They cast but do not receive: at this size a shadow map only paints stripes on them.
      this.meshes.push(m);
    }
    this.mesh = this.meshes[0];
    this.mesh.add(...this.meshes.slice(1));
    this.mesh.visible = true;
  }

  /** High quality adds surface grain and shadows. */
  setQuality(low: boolean): void {
    const map = low ? null : grainTexture();
    if (this.mat.normalMap !== map) {
      this.mat.normalMap = map;
      this.mat.needsUpdate = true;
    }
    for (const m of this.meshes) m.castShadow = !low;
  }

  /** Current transform of chunk `i`. */
  matrixAt(i: number, out: THREE.Matrix4): THREE.Matrix4 {
    const k = this.meshes.length;
    this.meshes[i % k].getMatrixAt(Math.floor(i / k), out);
    return out;
  }

  /** `dir` is an optional tangent along which the chunks are thrown. */
  spawn(n: THREE.Vector3, h: number, count: number, color: number, speed: number, size = 1, dir?: THREE.Vector3): void {
    const V = this.meshes.length;
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (i + 1) % this.max;
      this.count = Math.min(this.max, this.count + 1);
      const j = i * 3;
      _v.copy(n).multiplyScalar(surfaceRadius(n) + h);
      this.pos[j] = _v.x; this.pos[j + 1] = _v.y; this.pos[j + 2] = _v.z;
      randomUnit(_t).addScaledVector(n, 0.9);
      if (dir) _t.addScaledVector(dir, 0.8);
      _t.normalize().multiplyScalar(speed * (0.4 + Math.random()));
      this.vel[j] = _t.x; this.vel[j + 1] = _t.y; this.vel[j + 2] = _t.z;
      randomUnit(_t);
      const s5 = i * 5;
      this.spin[s5] = _t.x; this.spin[s5 + 1] = _t.y; this.spin[s5 + 2] = _t.z;
      this.spin[s5 + 3] = Math.random() * 6;
      this.spin[s5 + 4] = 6 + Math.random() * 10;
      this.scale[i] = size * (0.6 + Math.random() * 0.9);
      this.motion[i] = 1;
      // Drenched in its own blood, some pieces darker than others.
      bloodTone(_c.set(color)).multiplyScalar(0.45 + Math.random() * 0.75);
      this.meshes[i % V].setColorAt(Math.floor(i / V), _c);
      this.write(i);
    }
    this.meshes.forEach((m, v) => {
      m.count = Math.ceil(Math.max(0, this.count - v) / V);
      if (v) m.visible = m.count > 0;
      m.instanceColor!.needsUpdate = true;
      m.instanceMatrix.needsUpdate = true;
    });
  }

  private write(i: number): void {
    const j = i * 3, s5 = i * 5, r4 = i * 4;
    _q.setFromAxisAngle(_t.set(this.spin[s5], this.spin[s5 + 1], this.spin[s5 + 2]), this.spin[s5 + 3]);
    if (this.motion[i] < 1) _q.slerp(_q2.fromArray(this.rest, r4), 1 - this.motion[i] ** 2);
    _v.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]);
    _m.compose(_v, _q, _s.setScalar(this.scale[i]));
    const V = this.meshes.length;
    this.meshes[i % V].setMatrixAt(Math.floor(i / V), _m);
  }

  private land(i: number): void {
    const j = i * 3;
    _n.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]).normalize();
    surfaceNormal(_n, _v);
    rotateTangent(anyTangent(_v, _t), _v, this.spin[i * 5 + 3]);
    _s.crossVectors(_t, _v);
    _m.makeBasis(_t, _v, _s);
    _q2.setFromRotationMatrix(_m).toArray(this.rest, i * 4);
    this.motion[i] = 0.999;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.count; i++) {
      if (this.motion[i] <= 0) continue;
      dirty = true;
      if (this.motion[i] < 1) {
        this.motion[i] = Math.max(0, this.motion[i] - dt / SETTLE);
        this.write(i);
        continue;
      }
      const j = i * 3;
      let x = this.pos[j], y = this.pos[j + 1], z = this.pos[j + 2];
      const d = Math.hypot(x, y, z);
      const g = 20 * dt;
      this.vel[j] -= (x / d) * g; this.vel[j + 1] -= (y / d) * g; this.vel[j + 2] -= (z / d) * g;
      x += this.vel[j] * dt; y += this.vel[j + 1] * dt; z += this.vel[j + 2] * dt;
      this.spin[i * 5 + 3] += this.spin[i * 5 + 4] * dt;
      const d2 = Math.hypot(x, y, z);
      const ground = d2 < R + MAX_HEIGHT + REST ? R + REST + heightAt(x, y, z) : 0;
      if (d2 <= ground) {
        const k = ground / d2;
        const down = -(this.vel[j] * x + this.vel[j + 1] * y + this.vel[j + 2] * z) / d2;
        x *= k; y *= k; z *= k;
        this.pos[j] = x; this.pos[j + 1] = y; this.pos[j + 2] = z;
        if (down > 5) {
          // Hard impacts bounce once or twice; meat keeps little of its speed.
          const b = (down * 1.28) / d2;
          this.vel[j] = (this.vel[j] + x * b) * 0.55; this.vel[j + 1] = (this.vel[j + 1] + y * b) * 0.55; this.vel[j + 2] = (this.vel[j + 2] + z * b) * 0.55;
          this.spin[i * 5 + 4] *= 0.6;
        } else this.land(i);
      } else {
        this.pos[j] = x; this.pos[j + 1] = y; this.pos[j + 2] = z;
      }
      this.write(i);
    }
    if (dirty) for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }

  clear(): void {
    this.count = 0;
    this.next = 0;
    this.meshes.forEach((m, v) => {
      m.count = 0;
      if (v) m.visible = false;
    });
    this.motion.fill(0);
  }
}
