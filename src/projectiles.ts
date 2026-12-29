import * as THREE from 'three';
import { R, WEAPONS, type WeaponId } from './config';
import type { Game } from './game';
import { advance, chordDist, rotateTangent, surfaceMatrix, surfaceRadius } from './sphere';
import type { Alien } from './swarm';

type ShotKind = 'bolt' | 'grenade' | 'lance' | 'acid';

interface Shot {
  kind: ShotKind;
  n: THREE.Vector3;
  d: THREE.Vector3;
  speed: number;
  life: number;
  damage: number;
  /** height above ground and vertical speed (grenades) */
  h: number;
  vh: number;
  travel: number;
  /** sideways offset at the muzzle, faded out along the flight; visual only */
  offset: number;
  explosive: boolean;
  knock: number;
  length: number;
  color: THREE.Color;
  hit: Set<Alien>;
}

const MAX = 320;
const MAX_BLOBS = 80;
const ACID_SPEED = 8;
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _n = new THREE.Vector3();
const _d = new THREE.Vector3();
const _v = new THREE.Vector3();

/** Bolts, grenades, lances and acid, all flying along great circles. */
export class Projectiles {
  readonly list: Shot[] = [];
  private pool: Shot[] = [];
  private bolts: THREE.InstancedMesh;
  private blobs: THREE.InstancedMesh;

  constructor(private game: Game, parent: THREE.Object3D) {
    const make = (g: THREE.BufferGeometry, max: number) => {
      const m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial(), max);
      m.frustumCulled = false;
      m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
      parent.add(m);
      return m;
    };
    this.bolts = make(new THREE.BoxGeometry(0.09, 0.09, 1), MAX);
    this.blobs = make(new THREE.IcosahedronGeometry(0.2, 1), MAX_BLOBS);
  }

  private add(kind: ShotKind, n: THREE.Vector3, d: THREE.Vector3, speed: number, life: number, damage: number): Shot {
    // When full, the oldest shot gives up its slot.
    const s = (this.list.length >= MAX ? this.list.shift() : this.pool.pop()) ?? {
      kind, n: new THREE.Vector3(), d: new THREE.Vector3(), speed, life, damage, h: 1, vh: 0, travel: 0, offset: 0, explosive: false, knock: 0, length: 1, color: new THREE.Color(), hit: new Set<Alien>(),
    };
    s.kind = kind;
    s.n.copy(n);
    s.d.copy(d);
    s.speed = speed;
    s.life = life;
    s.damage = damage;
    s.h = 1.05;
    s.vh = s.travel = s.offset = s.knock = 0;
    s.explosive = false;
    s.length = 1;
    s.hit.clear();
    this.list.push(s);
    return s;
  }

  /** Fire one trigger pull of a projectile weapon from the ranger's position. */
  fire(id: WeaponId, explosive: boolean): void {
    const w = WEAPONS[id];
    const { p, f } = this.game;
    for (let i = 0; i < w.pellets; i++) {
      _d.copy(f);
      rotateTangent(_d, p, (Math.random() + Math.random() - 1) * w.spread);
      const kind: ShotKind = id === 'launcher' ? 'grenade' : id === 'lance' ? 'lance' : 'bolt';
      const s = this.add(kind, p, _d, w.speed * (w.pellets > 1 ? 0.85 + Math.random() * 0.3 : 1), w.life, w.damage);
      s.color.setRGB(...w.color);
      s.offset = 0.32;
      s.explosive = explosive && kind === 'bolt';
      s.knock = id === 'scatter' ? 2.2 : 1.4;
      s.length = id === 'lance' ? 3.2 : id === 'scatter' ? 0.6 : 1.1;
      if (kind === 'grenade') s.vh = 6;
    }
  }

  turretShot(n: THREE.Vector3, d: THREE.Vector3): void {
    const s = this.add('bolt', n, d, 40, 0.4, 10);
    s.color.setRGB(2.4, 1.0, 0.5);
    s.h = 0.9;
    s.length = 0.7;
    s.knock = 0.8;
  }

  spit(n: THREE.Vector3, d: THREE.Vector3): void {
    const s = this.add('acid', n, d, ACID_SPEED, 2, 10);
    s.color.setRGB(0.12, 1.7, 0.9);
    this.game.sfx.spit();
  }

  clear(): void {
    this.pool.push(...this.list);
    this.list.length = 0;
    this.render();
  }

  update(dt: number): void {
    const l = this.list;
    let w = 0;
    for (let i = 0; i < l.length; i++) {
      const s = l[i];
      if (this.step(s, dt)) l[w++] = s;
      else this.pool.push(s);
    }
    l.length = w;
  }

  /**
   * How far along this step's arc (radians) the shot first touches a circle of
   * `radius` metres around `c`, or -1. `_s` must hold n x d. Sweeping the whole
   * arc means fast bolts cannot tunnel through anything at low frame rates.
   */
  private sweep(s: Shot, c: THREE.Vector3, radius: number, arc: number): number {
    const lat = c.dot(_s) * R;
    if (lat > radius || lat < -radius) return -1;
    const along = Math.atan2(c.dot(s.d), c.dot(s.n));
    const half = Math.sqrt(radius * radius - lat * lat) / R;
    if (along + half < 0 || along - half > arc) return -1;
    return Math.max(0, along - half);
  }

  private step(s: Shot, dt: number): boolean {
    const game = this.game;
    const fx = game.stage;
    s.life -= dt;
    if (s.life <= 0) return false;
    const arc = (s.speed * dt) / R;
    _s.crossVectors(s.n, s.d);
    if (s.kind === 'grenade') {
      s.vh -= 18 * dt;
      s.h += s.vh * dt;
      if (s.h <= 0.1) {
        advance(s.n, s.d, s.speed * dt);
        this.detonate(s);
        return false;
      }
    }

    let stop = Infinity;
    if (s.kind !== 'lance') {
      for (const b of fx.boulders) {
        if (s.h > b.h) continue;
        const t = this.sweep(s, b.n, b.r * 0.95, arc);
        if (t >= 0 && t < stop) stop = t;
      }
    }
    let victim: Alien | null = null;
    if (s.kind === 'acid') {
      if (!game.dead && chordDist(s.n, game.p) < 0.75) {
        game.hurtPlayer(s.damage);
        fx.particles.burst(s.n, 1, Math.ceil(12 * fx.fx), 0x30ffb0, 4, 0.3, 0.4);
        return false;
      }
    } else {
      for (const a of game.swarm.list) {
        if (a.dead) continue;
        const pad = s.kind === 'lance' ? 0.45 : s.kind === 'grenade' ? 0.25 : 0.12;
        const t = this.sweep(s, a.n, a.def.radius + pad, arc);
        if (t < 0) continue;
        if (s.kind === 'lance') {
          if (s.hit.has(a)) continue;
          s.hit.add(a);
          game.swarm.damage(a, s.damage);
          fx.particles.burst(a.n, 0.8, Math.ceil(8 * fx.fx), a.def.blood, 5, 0.35, 0.4);
          game.sfx.hit();
        } else if (s.kind === 'grenade' && s.h > game.swarm.height(a) + 0.3) continue;
        else if (t < stop) {
          stop = t;
          victim = a;
        }
      }
    }

    if (stop !== Infinity) {
      advance(s.n, s.d, stop * R);
      if (s.kind === 'grenade') {
        this.detonate(s);
        return false;
      }
      if (victim) {
        game.swarm.damage(victim, s.damage, s.d, s.knock);
        fx.particles.burst(s.n, s.h, Math.ceil(3 * fx.fx), victim.def.blood, 4, 0.22, 0.35);
        game.sfx.hit();
      } else {
        fx.particles.burst(s.n, s.h, Math.ceil(5 * fx.fx), s.kind === 'acid' ? 0x30ffb0 : 0xffc070, 5, 0.14, 0.3);
      }
      if (s.explosive) game.explode(s.n, 1.8, 14, 0, 0xff8822, true);
      return false;
    }

    if (s.kind === 'lance') this.trail(s, arc);
    advance(s.n, s.d, s.speed * dt);
    s.travel += s.speed * dt;
    if (s.kind === 'grenade' || s.kind === 'acid') {
      if (Math.random() < dt * 45 * fx.fx) {
        _v.copy(s.n).multiplyScalar(surfaceRadius(s.n) + s.h);
        const g = s.kind === 'acid';
        fx.particles.spawn(_v, _d.copy(s.n).multiplyScalar(0.4), g ? 0.2 : 1.6, g ? 1.4 : 0.6, g ? 0.8 : 0.2, 0.28, 0.4, 0, 0, -0.6);
      }
    }
    return true;
  }

  private detonate(s: Shot): void {
    this.game.explode(s.n, 4, s.damage, 0, 0xff7020);
  }

  private trail(s: Shot, arc: number): void {
    const count = Math.ceil(5 * this.game.stage.fx);
    for (let i = 0; i < count; i++) {
      const a = (arc * i) / count;
      _n.copy(s.n).multiplyScalar(Math.cos(a)).addScaledVector(s.d, Math.sin(a));
      _v.copy(_n).multiplyScalar(surfaceRadius(_n) + s.h + (Math.random() - 0.5) * 0.15);
      _d.copy(_n).multiplyScalar(Math.random() * 0.8);
      this.game.stage.particles.spawn(_v, _d, 1.5, 0.35, 1.9, 0.34, 0.55, 0, 0, -0.7);
    }
  }

  render(): void {
    let b = 0;
    let g = 0;
    for (const s of this.list) {
      if (s.kind === 'bolt' || s.kind === 'lance') {
        if (s.travel < 1.2) continue;
        // The box trails behind the point, never reaching back past the muzzle.
        const len = Math.min(s.length, s.travel - 0.6);
        surfaceMatrix(_m, s.n, s.d, s.h);
        // Stretch the box from tail to head, both at flying height, so it pitches with the terrain.
        _n.copy(s.n).addScaledVector(s.d, -len / R).normalize();
        _n.multiplyScalar(surfaceRadius(_n) + s.h);
        const e = _m.elements;
        const off = -s.offset * Math.max(0, 1 - s.travel / 9);
        const thick = s.kind === 'lance' ? 1.9 : 1;
        for (let k = 0; k < 3; k++) {
          const tail = k === 0 ? _n.x : k === 1 ? _n.y : _n.z;
          e[8 + k] = e[12 + k] - tail;
          e[12 + k] = (e[12 + k] + tail) * 0.5 + e[k] * off;
          e[k] *= thick;
          e[4 + k] *= thick;
        }
        this.bolts.setMatrixAt(b, _m);
        this.bolts.setColorAt(b++, s.color);
      } else if (g < MAX_BLOBS) {
        surfaceMatrix(_m, s.n, s.d, s.h, s.kind === 'acid' ? 1.15 + 0.2 * Math.sin(s.life * 20) : 0.8);
        this.blobs.setMatrixAt(g, _m);
        this.blobs.setColorAt(g++, s.color);
      }
    }
    this.commit(this.bolts, b);
    this.commit(this.blobs, g);
  }

  private commit(m: THREE.InstancedMesh, count: number): void {
    m.count = count;
    m.visible = count > 0;
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor!.needsUpdate = true;
  }
}
