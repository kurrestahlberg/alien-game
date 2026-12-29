import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ALIEN_KINDS } from './config';
import { buildAlienGeometry, buildRanger, buildTurret } from './models';

const PARTS = ['body', 'legsA', 'legsB', 'glow'] as const;

describe('alien geometry', () => {
  it.each(ALIEN_KINDS)('%s has complete, finite, non-empty parts', (kind) => {
    const geo = buildAlienGeometry(kind);
    for (const name of PARTS) {
      const g = geo[name];
      expect(g, name).toBeInstanceOf(THREE.BufferGeometry);
      const count = g.getAttribute('position').count;
      expect(count, name).toBeGreaterThan(0);
      for (const attr of ['position', 'normal', 'color']) {
        const a = g.getAttribute(attr);
        expect(a, `${name}.${attr}`).toBeDefined();
        expect(a.count, `${name}.${attr}`).toBe(count);
        expect(Array.from(a.array).every(Number.isFinite), `${name}.${attr} finite`).toBe(true);
      }
    }
  });

  it.each(ALIEN_KINDS)('%s stands on the ground and is sensibly sized', (kind) => {
    const geo = buildAlienGeometry(kind);
    const box = new THREE.Box3();
    for (const name of PARTS) {
      geo[name].computeBoundingBox();
      box.union(geo[name].boundingBox!);
    }
    expect(box.min.y).toBeGreaterThanOrEqual(-0.05);
    expect(box.min.y).toBeLessThan(0.2); // and does not float
    const size = box.getSize(new THREE.Vector3());
    for (const v of [size.x, size.y, size.z]) {
      expect(v).toBeGreaterThan(0.3);
      expect(v).toBeLessThan(4);
    }
    expect(geo.height).toBeGreaterThan(0);
    expect(geo.height).toBeLessThan(4);
  });
});

describe('ranger and turret', () => {
  it('buildRanger() returns every part, all attached to the root', () => {
    const r = buildRanger();
    for (const name of ['torso', 'legL', 'legR', 'armL', 'gunArm', 'muzzle', 'shield'] as const) {
      expect(r[name], name).toBeInstanceOf(THREE.Object3D);
      let p: THREE.Object3D | null = r[name];
      while (p && p !== r.root) p = p.parent;
      expect(p, `${name} is under root`).toBe(r.root);
    }
    expect(r.shield.visible).toBe(false);
  });

  it('the ranger is about 1.7 m tall with its feet on the ground', () => {
    const r = buildRanger();
    r.shield.removeFromParent(); // the bubble is an effect, not the body
    const box = new THREE.Box3().setFromObject(r.root);
    expect(Math.abs(box.min.y)).toBeLessThan(0.05);
    const height = box.max.y - box.min.y;
    expect(height).toBeGreaterThan(1.4);
    expect(height).toBeLessThan(2.0);
  });

  it('buildTurret() returns a root containing the head', () => {
    const t = buildTurret();
    expect(t.head.parent).toBe(t.root);
    const box = new THREE.Box3().setFromObject(t.root);
    expect(box.min.y).toBeGreaterThan(-0.1);
    expect(box.max.y).toBeLessThan(2);
  });
});

describe('canvas textures', () => {
  it.skip('labelSprite() draws a label: needs a canvas 2D context, which neither node nor happy-dom provides', () => {});
  it.skip('splatTexture() draws a splat: needs a canvas 2D context, which neither node nor happy-dom provides', () => {});
});
