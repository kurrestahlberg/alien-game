import * as THREE from 'three';
import { surfaceRadius } from './sphere';

export { Decals, type SplatKind } from './fx-decals';
export { Gibs } from './fx-gibs';
export { P, Particles } from './fx-particles';
export { Rings } from './fx-rings';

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
