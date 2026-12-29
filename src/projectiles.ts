import * as THREE from 'three';
import { R, WEAPONS, type WeaponId } from './config';
import { P } from './fx';
import { Streaks, Trails, type Trail } from './fx-beams';
import { grenadeGeometry, propMaterial } from './fx-props';
import type { Game } from './game';
import { advance, chordDist, rotateTangent, surfaceMatrix, surfaceRadius } from './sphere';
import type { Quality } from './stage';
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
  /** radius of the glow, metres */
  width: number;
  /** ribbon left behind by the lance */
  trail: Trail | null;
  color: THREE.Color;
  hit: Set<Alien>;
}

const MAX = 320;
const MAX_BLOBS = 80;
const MAX_GRENADES = 24;
const ACID_SPEED = 8;
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _n = new THREE.Vector3();
const _d = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);
const _q = new THREE.Quaternion();
const _rot = new THREE.Matrix4();
const _c = new THREE.Color();

/** Translucent slime that wobbles as it flies: dark and saturated in the middle, bright at the rim. */
function acidMaterial(time: THREE.IUniform<number>): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0x0c6b4c, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.8 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <beginnormal_vertex>',
        `float id = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
        vec3 wave = sin(position.zxy * 17.0 + uTime * vec3(13.0, 11.0, 15.0) + id);
        vec3 objectNormal = normalize(normal - 0.45 * wave * cos(position.zxy * 9.0));`,
      )
      // Stretched along the flight (+Z), with a drip of a tail.
      .replace('#include <begin_vertex>', 'vec3 transformed = position * (1.0 + 0.13 * wave) + vec3(0.0, 0.0, -0.9 * max(0.0, -position.z) * (1.0 - 3.5 * length(position.xy)));');
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 1.6);
      totalEmissiveRadiance += vec3(0.02, 0.42, 0.22) * (0.35 + 1.5 * rim);
      diffuseColor.a = mix(0.72, 1.0, rim);`,
    );
  };
  return mat;
}

/** Bolts, grenades, lances and acid, all flying along great circles. */
export class Projectiles {
  readonly list: Shot[] = [];
  private pool: Shot[] = [];
  private streaks = new Streaks(MAX + MAX_BLOBS * 2);
  private trails = new Trails();
  private blobs: THREE.InstancedMesh;
  private grenades: THREE.InstancedMesh;
  private time: THREE.IUniform<number> = { value: 0 };
  private quality: Quality | null = null;

  constructor(private game: Game, parent: THREE.Object3D) {
    const make = (g: THREE.BufferGeometry, m: THREE.Material, max: number) => {
      const im = new THREE.InstancedMesh(g, m, max);
      im.frustumCulled = false;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      parent.add(im);
      return im;
    };
    this.blobs = make(new THREE.IcosahedronGeometry(0.2, 5), acidMaterial(this.time), MAX_BLOBS);
    this.grenades = make(grenadeGeometry(), propMaterial(), MAX_GRENADES);
    this.grenades.castShadow = true;
    parent.add(this.streaks.mesh, this.trails.mesh);
    // The great shockwave throws its dust with the common particles.
    game.stage.rings.dust = game.stage.particles;
  }

  private recycle(): Shot | undefined {
    const s = this.list.shift();
    if (s?.trail) s.trail.flying = false;
    return s;
  }

  private add(kind: ShotKind, n: THREE.Vector3, d: THREE.Vector3, speed: number, life: number, damage: number): Shot {
    // When full, the oldest shot gives up its slot.
    const s = (this.list.length >= MAX ? this.recycle() : this.pool.pop()) ?? {
      kind, n: new THREE.Vector3(), d: new THREE.Vector3(), speed, life, damage, h: 1, vh: 0, travel: 0, offset: 0, explosive: false, knock: 0, length: 1, width: 0.2, trail: null, color: new THREE.Color(), hit: new Set<Alien>(),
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
    s.width = 0.2;
    s.trail = null;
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
      s.length = id === 'lance' ? 3.2 : id === 'scatter' ? 1.7 : id === 'minigun' ? 2.2 : 1.5;
      s.width = id === 'lance' ? 0.55 : id === 'scatter' ? 0.09 : id === 'minigun' ? 0.12 : 0.24;
      if (kind === 'grenade') s.vh = 6;
      if (kind === 'lance') s.trail = this.trails.start(s.n, s.d, s.h, s.speed, s.offset);
    }
    this.muzzle(id);
  }

  /** Flash and smoke at the end of the barrel. */
  private muzzle(id: WeaponId): void {
    const { p, f, stage } = this.game;
    _w.crossVectors(f, p);
    _v.copy(p).multiplyScalar(surfaceRadius(p) + 1.1).addScaledVector(f, 1.35).addScaledVector(_w, 0.32);
    _d.copy(f).multiplyScalar(2.4).addScaledVector(p, 0.5);
    const [r, g, b] = WEAPONS[id].color;
    const heavy = id === 'scatter' || id === 'launcher';
    stage.particles.muzzle(_v, _d, r, g, b, heavy ? 1.5 : id === 'lance' ? 1.9 : 0.85, heavy ? 1 : id === 'minigun' ? 0.3 : 0.12);
    if (id !== 'scatter') return;
    for (let i = Math.ceil(7 * stage.fx); i > 0; i--) {
      _d.copy(f).multiplyScalar(6 + Math.random() * 9).addScaledVector(_w, (Math.random() - 0.5) * 5).addScaledVector(p, Math.random() * 3 - 0.5);
      stage.particles.spawn(_v, _d, 5, 2.4, 0.5, 0.05, 0.15 + Math.random() * 0.2, 10, 1.5, 0, P.Spark);
    }
  }

  turretShot(n: THREE.Vector3, d: THREE.Vector3): void {
    const s = this.add('bolt', n, d, 40, 0.4, 10);
    s.color.setRGB(2.4, 1.0, 0.5);
    s.h = 0.9;
    s.length = 1.4;
    s.width = 0.12;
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
    this.trails.clear();
    this.render();
  }

  update(dt: number): void {
    this.time.value += dt;
    this.game.stage.decals.tick(dt);
    this.trails.update(dt);
    const l = this.list;
    let w = 0;
    for (let i = 0; i < l.length; i++) {
      const s = l[i];
      if (this.step(s, dt)) l[w++] = s;
      else {
        if (s.trail) s.trail.flying = false;
        s.trail = null;
        this.pool.push(s);
      }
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
        this.splash(s.n, 1, 14);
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
          fx.particles.blood(a.n, 0.8, Math.ceil(12 * fx.fx), a.def.blood, 6, 0.3, s.d);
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
        fx.particles.blood(s.n, s.h, Math.ceil(5 * fx.fx), victim.def.blood, 5, 0.24, s.d);
        game.sfx.hit();
      } else if (s.kind === 'acid') this.splash(s.n, s.h, 9);
      else {
        // Bolt on stone: sparks and a puff of rock dust.
        fx.particles.burst(s.n, s.h, Math.ceil(6 * fx.fx), 0xffc070, 6, 0.14, 0.35);
        fx.particles.burst(s.n, s.h, Math.ceil(2 * fx.fx), 0x5a5048, 1.5, 0.25, 0.4);
      }
      if (s.explosive) game.explode(s.n, 1.8, 14, 0, 0xff8822, true);
      return false;
    }

    advance(s.n, s.d, s.speed * dt);
    s.travel += s.speed * dt;
    if (s.trail) {
      s.trail.angle += arc;
      if (Math.random() < dt * 30 * fx.fx) {
        // Sparks shaken off the beam head.
        _v.copy(s.n).multiplyScalar(surfaceRadius(s.n) + s.h);
        _d.copy(s.d).multiplyScalar(9).addScaledVector(s.n, 2 + Math.random() * 3).addScaledVector(_s, (Math.random() - 0.5) * 9);
        fx.particles.spawn(_v, _d, 3.4, 1.1, 4.4, 0.06, 0.5, 9, 1.5, 0, P.Spark);
      }
    }
    if (s.kind === 'grenade' || s.kind === 'acid') this.shed(s, dt);
    return true;
  }

  /** What grenades and acid leave in the air: a line of smoke, or drips. */
  private shed(s: Shot, dt: number): void {
    const fx = this.game.stage;
    if (Math.random() >= dt * 45 * fx.fx) return;
    _v.copy(s.n).multiplyScalar(surfaceRadius(s.n) + s.h);
    if (s.kind === 'acid') {
      _d.copy(s.d).multiplyScalar(ACID_SPEED * 0.5).addScaledVector(s.n, Math.random() * 1.5);
      fx.particles.spawn(_v, _d, 0.03, 0.4, 0.25, 0.1 + Math.random() * 0.14, 0.7, 13, 0.5, 0, P.Blood);
      return;
    }
    _d.copy(s.n).multiplyScalar(0.3 + Math.random() * 0.4);
    fx.particles.spawn(_v, _d, 0.4, 0.39, 0.38, 0.16, 0.7 + Math.random() * 0.4, -0.4, 0.5, 3.2, P.Smoke, 0.45);
  }

  /** Acid bursting on something. */
  private splash(n: THREE.Vector3, h: number, count: number): void {
    const fx = this.game.stage;
    fx.particles.blood(n, h, Math.ceil(count * fx.fx), 0x14b07c, 4.5, 0.3);
    fx.decals.add(n, 0.45 + Math.random() * 0.25, 0x14b07c, 0.4, 'drops');
  }

  private detonate(s: Shot): void {
    this.game.explode(s.n, 4, s.damage, 0, 0xff7020);
  }

  /** Effects follow the stage's quality; checked here because this runs before every draw. */
  private syncQuality(): void {
    const { stage } = this.game;
    if (stage.quality === this.quality) return;
    this.quality = stage.quality;
    const low = stage.quality === 'low';
    stage.particles.setQuality(low);
    stage.decals.setQuality(low);
    stage.gibs.setQuality(low);
  }

  render(): void {
    this.syncQuality();
    const { streaks } = this;
    let blobs = 0;
    let grenades = 0;
    streaks.begin();
    for (const s of this.list) {
      if (s.kind === 'bolt' || s.kind === 'lance') {
        if (s.travel < 1.2) continue;
        // The glow trails behind the point, never reaching back past the muzzle.
        const len = Math.min(s.length, s.travel - 0.6);
        _w.crossVectors(s.d, s.n).multiplyScalar(s.offset * Math.max(0, 1 - s.travel / 9));
        _v.copy(s.n).multiplyScalar(surfaceRadius(s.n) + s.h).add(_w);
        // Head and tail are both at flying height, so the streak pitches with the terrain.
        _n.copy(s.n).addScaledVector(s.d, -len / R).normalize();
        _n.multiplyScalar(surfaceRadius(_n) + s.h).add(_w);
        streaks.add(_v, _n, s.width, 0.34, s.color, s.kind === 'lance' ? 1.6 : 1.25);
        if (s.kind === 'lance') streaks.add(_v, _v, 1.3, 0.12, s.color, 0.7);
      } else if (s.kind === 'acid') {
        if (blobs >= MAX_BLOBS) continue;
        surfaceMatrix(_m, s.n, s.d, s.h, 1.1);
        this.blobs.setMatrixAt(blobs++, _m);
        _v.setFromMatrixPosition(_m);
        streaks.add(_v, _v, 0.62, 0, s.color, 0.32);
      } else if (grenades < MAX_GRENADES) {
        surfaceMatrix(_m, s.n, s.d, s.h, 1.25);
        // Tumbling end over end.
        _rot.makeRotationFromQuaternion(_q.setFromAxisAngle(_w.set(1, 0.25, 0).normalize(), s.travel * 1.1));
        _m.multiply(_rot);
        this.grenades.setMatrixAt(grenades++, _m);
        // The fuse light sits on the tail and blinks.
        _v.setFromMatrixPosition(_m).addScaledVector(_w.copy(_z).transformDirection(_m), -0.27);
        if (Math.sin(s.travel * 4) > -0.2) streaks.add(_v, _v, 0.34, 0.2, _c.setRGB(3, 0.45, 0.1), 1);
      }
    }
    streaks.end();
    this.trails.render();
    this.commit(this.blobs, blobs);
    this.commit(this.grenades, grenades);
  }

  private commit(m: THREE.InstancedMesh, count: number): void {
    m.count = count;
    m.visible = count > 0;
    m.instanceMatrix.needsUpdate = true;
  }
}
