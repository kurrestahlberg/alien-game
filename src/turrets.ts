import * as THREE from 'three';
import { DURATION } from './config';
import type { Game } from './game';
import { buildTurret, type TurretModel } from './models';
import { surfaceMatrix, tangentToward } from './sphere';

const MAX = 3;
const RATE = 5;
const RANGE = 11;

export interface Turret {
  model: TurretModel;
  n: THREE.Vector3;
  fwd: THREE.Vector3;
  life: number;
  cd: number;
  yaw: number;
}

const _d = new THREE.Vector3();
const _x = new THREE.Vector3();

/** Sentry guns: placed where the ranger stood, tracking whatever is closest. */
export class Turrets {
  readonly list: Turret[] = [];
  private spare: TurretModel[] = [];

  constructor(private game: Game, private parent: THREE.Object3D) {
    for (let i = 0; i < MAX; i++) {
      const m = buildTurret();
      m.root.matrixAutoUpdate = false;
      this.spare.push(m);
    }
  }

  deploy(n: THREE.Vector3, fwd: THREE.Vector3): void {
    if (this.list.length >= MAX) this.retire(0);
    const t: Turret = { model: this.spare.pop()!, n: n.clone(), fwd: fwd.clone(), life: DURATION.turret, cd: 0.3, yaw: 0 };
    surfaceMatrix(t.model.root.matrix, t.n, t.fwd, 0, 1.15);
    this.parent.add(t.model.root);
    this.list.push(t);
  }

  private retire(i: number): void {
    const [t] = this.list.splice(i, 1);
    this.parent.remove(t.model.root);
    this.spare.push(t.model);
    this.game.stage.particles.burst(t.n, 0.7, 14, 0xffb060, 4, 0.2, 0.4);
  }

  clear(): void {
    while (this.list.length) this.retire(0);
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.retire(i);
        continue;
      }
      t.cd = Math.max(t.cd - dt, -0.1);
      const a = this.game.swarm.nearest(t.n, RANGE);
      if (!a) {
        t.yaw += dt * 0.8;
      } else {
        tangentToward(t.n, a.n, _d);
        const want = Math.atan2(_d.dot(_x.crossVectors(t.n, t.fwd)), _d.dot(t.fwd));
        const diff = Math.atan2(Math.sin(want - t.yaw), Math.cos(want - t.yaw));
        t.yaw += diff * Math.min(1, dt * 14);
        if (t.cd <= 0 && Math.abs(diff) < 0.35) {
          t.cd += 1 / RATE;
          this.game.projectiles.turretShot(t.n, _d);
          this.game.sfx.shoot('turret');
        }
      }
      t.model.head.rotation.y = t.yaw;
    }
  }
}
