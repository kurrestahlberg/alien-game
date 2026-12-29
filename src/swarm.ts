import * as THREE from 'three';
import { ALIENS, ALIEN_KINDS, R, type AlienDef, type AlienKind } from './config';
import type { Game } from './game';
import { buildAlienGeometry } from './models';
import { advance, anyTangent, chordDist, randomUnit, rotateTangent, surfaceMatrix, surfaceRadius, tangentToward, toTangent } from './sphere';
import { pushOut } from './world';

export const MAX_ALIENS = 150;
const EMERGE = 0.7;
const PLAYER_BODY = 0.4;
const FUSE_RANGE = 1.8;

export interface Alien {
  kind: AlienKind;
  def: AlienDef;
  n: THREE.Vector3;
  fwd: THREE.Vector3;
  /** knockback velocity (tangent), m/s */
  kb: THREE.Vector3;
  hp: number;
  maxHp: number;
  speed: number;
  age: number;
  phase: number;
  /** -1 or +1: which way it strafes or slides round obstacles */
  side: number;
  blocked: number;
  emerge: number;
  flash: number;
  burn: number;
  melee: number;
  /** spit / charge / brood cooldown */
  timer: number;
  charge: number;
  dead: boolean;
  /** died by its own fuse: no score, no drop */
  suicide: boolean;
  /** last shockwave that touched it */
  nukeId: number;
}

interface KindMeshes {
  body: THREE.InstancedMesh;
  legsA: THREE.InstancedMesh;
  legsB: THREE.InstancedMesh;
  glow: THREE.InstancedMesh;
  height: number;
  count: number;
}

const _d = new THREE.Vector3();
const _t = new THREE.Vector3();
const _x = new THREE.Vector3();
const _leg = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _c = new THREE.Color();
const _g = new THREE.Color();

const isHeavy = (a: Alien) => a.kind === 'brute' || a.kind === 'boss';

export class Swarm {
  readonly list: Alien[] = [];
  readonly deaths: Alien[] = [];
  private pool: Alien[] = [];
  private meshes = {} as Record<AlienKind, KindMeshes>;

  constructor(private game: Game, parent: THREE.Object3D) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6 });
    // A coloured edge light, strongest on facets turned away from the camera, keeps silhouettes legible in the dark.
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.0);
        totalEmissiveRadiance += (vec3(0.10, 0.16, 0.42) + diffuseColor.rgb * 1.3) * rim * 0.55;`,
      );
    };
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    for (const kind of ALIEN_KINDS) {
      const geo = buildAlienGeometry(kind);
      const make = (g: THREE.BufferGeometry, m: THREE.Material, shadow: boolean) => {
        const im = new THREE.InstancedMesh(g, m, ALIENS[kind].cap);
        im.frustumCulled = false;
        im.castShadow = shadow;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(ALIENS[kind].cap * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.visible = false;
        parent.add(im);
        return im;
      };
      this.meshes[kind] = {
        body: make(geo.body, mat, true),
        legsA: make(geo.legsA, mat, true),
        legsB: make(geo.legsB, mat, true),
        glow: make(geo.glow, glowMat, false),
        height: geo.height,
        count: 0,
      };
    }
  }

  height(a: Alien): number {
    return this.meshes[a.kind].height * a.def.scale;
  }

  countOf(kind: AlienKind): number {
    let c = 0;
    for (const a of this.list) if (a.kind === kind && !a.dead) c++;
    return c;
  }

  clear(): void {
    this.pool.push(...this.list);
    this.list.length = 0;
    this.deaths.length = 0;
    this.render();
  }

  spawn(kind: AlienKind, n: THREE.Vector3, wave: number): Alien | null {
    const def = ALIENS[kind];
    if (this.list.length >= MAX_ALIENS || this.countOf(kind) >= def.cap) return null;
    const a: Alien = this.pool.pop() ?? ({ n: new THREE.Vector3(), fwd: new THREE.Vector3(), kb: new THREE.Vector3() } as Alien);
    a.kind = kind;
    a.def = def;
    a.n.copy(n);
    tangentToward(n, this.game.p, a.fwd);
    a.kb.set(0, 0, 0);
    a.maxHp = a.hp = def.hp * (1 + 0.06 * (wave - 1));
    a.speed = def.speed * Math.min(1.25, 1 + 0.015 * wave) * (0.9 + Math.random() * 0.2);
    a.age = Math.random() * 10;
    a.phase = Math.random() * 6;
    a.side = Math.random() < 0.5 ? -1 : 1;
    a.blocked = a.emerge = a.flash = a.burn = a.melee = a.charge = 0;
    a.timer = 1 + Math.random() * 1.5;
    a.dead = a.suicide = false;
    a.nukeId = 0;
    this.list.push(a);
    this.game.stage.particles.burst(n, 0.2, Math.ceil((5 + def.radius * 8) * this.game.stage.fx), 0x5a4a3a, 3 + def.radius, 0.35, 0.6, 9, 1.2);
    return a;
  }

  /** `dir` is an optional tangent-ish direction for the knockback. */
  damage(a: Alien, amount: number, dir: THREE.Vector3 | null = null, knock = 0): void {
    if (a.dead) return;
    a.hp -= amount;
    a.flash = 0.08;
    if (dir && knock && !isHeavy(a)) a.kb.addScaledVector(dir, knock / (a.def.radius * 2)).clampLength(0, 9);
    if (a.hp <= 0) this.kill(a);
  }

  kill(a: Alien): void {
    if (a.dead) return;
    a.dead = true;
    this.deaths.push(a);
  }

  /** Remove the dead; call once their deaths have been processed. */
  compact(): void {
    const l = this.list;
    let w = 0;
    for (let i = 0; i < l.length; i++) {
      if (l[i].dead) this.pool.push(l[i]);
      else l[w++] = l[i];
    }
    l.length = w;
  }

  update(dt: number): void {
    const { game, list } = this;
    const p = game.p;
    const alive = !game.dead;
    // The list can grow while iterating (a boss broods); newcomers start next frame.
    const count = list.length;
    for (let i = 0; i < count; i++) {
      const a = list[i];
      if (a.dead) continue;
      a.age += dt;
      a.flash = Math.max(0, a.flash - dt);
      if (a.burn > 0) this.updateBurn(a, dt);
      if (a.dead) continue;
      if (a.emerge < EMERGE) {
        a.emerge += dt;
        continue;
      }
      a.melee -= dt;
      a.timer -= dt;
      const reach = a.def.radius;
      const dist = R * Math.acos(Math.min(1, a.n.dot(p)));
      tangentToward(a.n, p, _d);
      _t.copy(_d); // where it looks
      let speed = a.speed;
      switch (a.kind) {
        case 'crawler':
          rotateTangent(_d, a.n, 0.3 * Math.sin(a.age * 2.3));
          _t.copy(_d);
          break;
        case 'skitter':
          if (dist > 2) rotateTangent(_d, a.n, 1.0 * Math.sin(a.age * 5.5));
          _t.copy(_d);
          break;
        case 'spitter':
          if (dist < 5) _d.negate();
          else if (dist < 9.5) {
            rotateTangent(_d, a.n, a.side * (dist < 8 ? 1.8 : 1.4));
            speed *= 0.8;
          }
          if (alive && dist < 11.5 && a.timer <= 0) {
            a.timer = 2 + Math.random() * 0.5;
            game.projectiles.spit(a.n, _t);
          }
          break;
        case 'bloater':
          rotateTangent(_d, a.n, 0.25 * Math.sin(a.age * 3));
          if (alive && dist < FUSE_RANGE) {
            a.suicide = true;
            this.kill(a);
            continue;
          }
          break;
        case 'brute':
          if (a.charge > 0) {
            a.charge -= dt;
            speed *= 2.2;
            // Committed: it can be side-stepped.
            _d.copy(a.fwd).addScaledVector(_t, dt * 1.5);
            toTangent(_d, a.n);
            _t.copy(_d);
          } else if (alive && dist < 9 && a.timer <= 0) {
            a.charge = 1.5;
            a.timer = 5;
          }
          break;
        case 'boss':
          if (alive && a.timer <= 0) {
            a.timer = 4;
            this.brood(a);
          }
          break;
      }
      if (a.blocked > 0) {
        a.blocked -= dt;
        rotateTangent(_d, a.n, a.side * 0.9);
      }
      a.phase += dt * speed * (4.2 / Math.sqrt(a.def.scale));
      if (dist > reach + PLAYER_BODY) advance(a.n, _d, Math.min(speed * dt, dist), a.fwd);

      const kb = a.kb.length();
      if (kb > 0.05) {
        _x.copy(a.kb).divideScalar(kb);
        advance(a.n, toTangent(_x, a.n), kb * dt, a.fwd);
        a.kb.copy(_x).multiplyScalar(kb * Math.max(0, 1 - 7 * dt));
      }
      const b = pushOut(game.stage.boulders, a.n, reach * 0.8);
      if (b) {
        // Slide round the side it is already on.
        if (a.blocked <= 0) {
          tangentToward(a.n, b.n, _x);
          a.side = _leg.crossVectors(a.n, _d).dot(_x) > 0 ? -1 : 1;
        }
        a.blocked = 0.35;
      }
      a.fwd.addScaledVector(_t, Math.min(1, dt * 7));
      toTangent(a.fwd, a.n);

      if (alive && dist < reach + 0.6 && a.melee <= 0 && a.def.damage > 0) {
        a.melee = 0.8;
        game.hurtPlayer(a.def.damage);
      }
      const overlap = reach + PLAYER_BODY - dist;
      if (alive && overlap > 0) {
        tangentToward(a.n, p, _x);
        if (isHeavy(a)) game.shovePlayer(a.n, overlap);
        else advance(a.n, _x, -overlap, a.fwd);
      }
    }
    this.separate();
  }

  private updateBurn(a: Alien, dt: number): void {
    a.burn -= dt;
    if (Math.random() < dt * 14 * this.game.stage.fx) {
      randomUnit(_t).multiplyScalar(0.8).addScaledVector(a.n, 1.6);
      _x.copy(a.n).multiplyScalar(surfaceRadius(a.n) + this.height(a) * (0.3 + Math.random() * 0.6));
      this.game.stage.particles.spawn(_x, _t, 1.8, 0.6 + Math.random() * 0.4, 0.1, 0.4 * a.def.scale, 0.45, -3, 1, -0.5);
    }
    const flash = a.flash;
    this.damage(a, 10 * dt);
    a.flash = flash;
  }

  private brood(a: Alien): void {
    for (let k = -1; k <= 1; k++) {
      _x.copy(a.n);
      _leg.copy(a.fwd);
      rotateTangent(_leg, _x, k * 1.1 + Math.PI);
      advance(_x, _leg, a.def.radius + 0.9);
      this.spawn('skitter', _x, this.game.wave);
    }
  }

  /** Pairwise push so the swarm spreads instead of stacking. */
  private separate(): void {
    const l = this.list;
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      if (a.dead) continue;
      const an = a.n;
      for (let j = i + 1; j < l.length; j++) {
        const b = l[j];
        if (b.dead) continue;
        const bn = b.n;
        const min = (a.def.radius + b.def.radius) * 0.95 / R;
        // For unit vectors |a-b|^2 = 2 - 2 a.b
        const d2 = 2 - 2 * (an.x * bn.x + an.y * bn.y + an.z * bn.z);
        if (d2 >= min * min) continue;
        const d = Math.sqrt(Math.max(d2, 1e-9));
        _x.subVectors(an, bn);
        if (d2 < 1e-8) anyTangent(an, _x).multiplyScalar(d);
        const push = ((min - d) / d) * 0.35;
        const ma = a.def.radius ** 3, mb = b.def.radius ** 3;
        an.addScaledVector(_x, (push * mb) / (ma + mb)).normalize();
        bn.addScaledVector(_x, (-push * ma) / (ma + mb)).normalize();
      }
    }
  }

  /** Nearest living alien within `range` metres (straight-line). */
  nearest(n: THREE.Vector3, range: number): Alien | null {
    let best: Alien | null = null;
    let bd = range;
    for (const a of this.list) {
      if (a.dead) continue;
      const d = chordDist(a.n, n) - a.def.radius * 0.5;
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  /** Write every alien's transform into the instanced meshes. */
  render(): void {
    for (const k of ALIEN_KINDS) this.meshes[k].count = 0;
    const p = this.game.p;
    for (const a of this.list) {
      if (a.dead) continue;
      const ms = this.meshes[a.kind];
      const i = ms.count++;
      toTangent(a.fwd, a.n);
      let scale = a.def.scale;
      let glow = a.kind === 'boss' ? 1.8 : 2.4;
      if (a.kind === 'bloater') {
        const near = Math.max(0, 1 - chordDist(a.n, p) / 6);
        const pulse = Math.sin(a.age * (4 + 22 * near));
        scale *= 1 + (0.05 + 0.09 * near) * pulse;
        glow = 1.6 + pulse * 0.9 + near * 1.6 * (pulse > 0 ? 1 : 0);
      }
      const rise = Math.min(1, a.emerge / EMERGE);
      const h = -(1 - rise) * ms.height * a.def.scale * 1.05;
      surfaceMatrix(_m, a.n, a.fwd, h + Math.abs(Math.sin(a.phase)) * 0.07 * scale, scale);
      ms.body.setMatrixAt(i, _m);
      ms.glow.setMatrixAt(i, _m);
      const swing = 0.35 * Math.sin(a.phase);
      surfaceMatrix(_m, a.n, rotateTangent(_leg.copy(a.fwd), a.n, swing), h, scale);
      ms.legsA.setMatrixAt(i, _m);
      surfaceMatrix(_m, a.n, rotateTangent(_leg.copy(a.fwd), a.n, -swing), h, scale);
      ms.legsB.setMatrixAt(i, _m);

      if (a.flash > 0) _c.setRGB(4, 4, 4);
      else if (a.burn > 0) _c.setRGB(3 + Math.sin(a.age * 40), 1.3, 0.5);
      else if (a.charge > 0) _c.setRGB(2.4, 1, 1);
      else _c.setRGB(1, 1, 1);
      ms.body.setColorAt(i, _c);
      ms.legsA.setColorAt(i, _c);
      ms.legsB.setColorAt(i, _c);
      ms.glow.setColorAt(i, _g.setScalar(a.flash > 0 ? 4 : glow));
    }
    for (const k of ALIEN_KINDS) {
      const ms = this.meshes[k];
      this.commit(ms.body, ms.count);
      this.commit(ms.legsA, ms.count);
      this.commit(ms.legsB, ms.count);
      this.commit(ms.glow, ms.count);
    }
  }

  private commit(m: THREE.InstancedMesh, count: number): void {
    m.count = count;
    m.visible = count > 0;
    if (!count) return;
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor!.needsUpdate = true;
  }
}
