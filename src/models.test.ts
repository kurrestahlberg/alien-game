import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ALIEN_HEIGHT, buildAlienGeometry as build, type AlienGeo, type Detail } from './char-aliens';
import { MeshBuilder, ball } from './char-mesh';
import { ALIEN_KINDS, type AlienKind } from './config';
import { buildRanger, buildTurret, poseRanger, type RangerModel } from './models';

const PARTS = ['body', 'legsA', 'legsB', 'glow', 'merged'] as const;
const ATTRS = ['position', 'normal', 'color', 'aSurf', 'aRig'] as const;
const DETAILS: Detail[] = ['high', 'low'];
const CASES = ALIEN_KINDS.flatMap((k) => DETAILS.map((d) => [k, d] as const));

const cache = new Map<string, AlienGeo>();
/** Sculpting is not free; build each model once. */
function buildAlienGeometry(kind: AlienKind, detail: Detail = 'high'): AlienGeo {
  const id = kind + detail;
  if (!cache.has(id)) cache.set(id, build(kind, detail));
  return cache.get(id)!;
}
const triangles = (g: THREE.BufferGeometry) => g.index!.count / 3;

function expectSound(g: THREE.BufferGeometry, name: string): void {
  const count = g.getAttribute('position').count;
  expect(count, name).toBeGreaterThan(0);
  for (const attr of ATTRS) {
    const a = g.getAttribute(attr);
    expect(a, `${name}.${attr}`).toBeDefined();
    expect(a.count, `${name}.${attr}`).toBe(count);
    expect(Array.from(a.array).every(Number.isFinite), `${name}.${attr} finite`).toBe(true);
  }
  const n = g.getAttribute('normal');
  let worst = 0;
  for (let i = 0; i < n.count; i++) worst = Math.max(worst, Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1));
  expect(worst, `${name} unit normals`).toBeLessThan(1e-3);
  expect(Array.from(g.index!.array).every((i) => i < count), `${name} indices`).toBe(true);
}

/** Share of triangles whose winding agrees with their vertex normals. */
function facingOut(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), idx = g.index!;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), m = new THREE.Vector3();
  let good = 0;
  for (let i = 0; i < idx.count; i += 3) {
    const [i0, i1, i2] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
    a.fromBufferAttribute(p, i0);
    b.fromBufferAttribute(p, i1).sub(a);
    c.fromBufferAttribute(p, i2).sub(a);
    m.set(n.getX(i0) + n.getX(i1) + n.getX(i2), n.getY(i0) + n.getY(i1) + n.getY(i2), n.getZ(i0) + n.getZ(i1) + n.getZ(i2));
    if (b.cross(c).dot(m) >= 0) good++;
  }
  return good / (idx.count / 3);
}

describe('mesh builder', () => {
  it('polygonises a ball: closed, on the surface, facing out', () => {
    const g = new MeshBuilder().sculpt(ball(0.1, 0.2, -0.1, 0.4), 0.05, () => {}).build();
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) expect(Math.hypot(p.getX(i) - 0.1, p.getY(i) - 0.2, p.getZ(i) + 0.1)).toBeCloseTo(0.4, 3);
    expect(facingOut(g)).toBe(1);
    // Closed surface of genus 0: V - E + F = 2 with E = 3F / 2.
    expect(p.count - triangles(g) / 2).toBe(2);
  });

  it('tubes, orbs and mirrored copies face out', () => {
    const m = new MeshBuilder().tube([{ p: [0, 0, 0], r: 0.1 }, { p: [0.2, 0.5, 0], r: 0.08 }, { p: [0.6, 0.6, 0.1], r: 0.01 }], 9, 4, () => {}, { capStart: true }).orb([1, 0, 0], [0.2, 0.1, 0.3], 10, () => {});
    expect(facingOut(m.build())).toBe(1);
    expect(facingOut(new MeshBuilder().add(m, true).build())).toBe(1);
  });
});

describe('alien geometry', () => {
  it.each(CASES)('%s (%s) has complete, finite, non-empty parts', (kind, detail) => {
    const geo = buildAlienGeometry(kind, detail);
    for (const name of PARTS) expectSound(geo[name], name);
    expect(triangles(geo.merged)).toBe(triangles(geo.body) + triangles(geo.legsA) + triangles(geo.legsB) + triangles(geo.glow));
    expect(facingOut(geo.merged)).toBeGreaterThan(0.97);
  });

  it.each(CASES)('%s (%s) stands on the ground and is sensibly sized', (kind, detail) => {
    const { merged } = buildAlienGeometry(kind, detail);
    merged.computeBoundingBox();
    const box = merged.boundingBox!;
    expect(box.min.y).toBeGreaterThanOrEqual(-0.05);
    expect(box.min.y).toBeLessThan(0.05); // and does not float
    const size = box.getSize(new THREE.Vector3());
    for (const v of [size.x, size.y, size.z]) {
      expect(v).toBeGreaterThan(0.3);
      expect(v).toBeLessThan(4);
    }
  });

  it('gameplay heights do not depend on the sculpts', () => {
    expect(ALIEN_HEIGHT).toEqual({ crawler: 0.8, skitter: 0.8, spitter: 1.25, bloater: 1.5, brute: 1.25, boss: 1.6 });
    for (const [kind, detail] of CASES) expect(buildAlienGeometry(kind, detail).height).toBe(ALIEN_HEIGHT[kind]);
  });

  it('stays within its triangle budgets', () => {
    const budget: Record<AlienKind, [high: number, low: number]> = {
      crawler: [5500, 2000], skitter: [4500, 2000], spitter: [7500, 2800], bloater: [8500, 3200], brute: [15000, 4200], boss: [22000, 5500],
    };
    for (const kind of ALIEN_KINDS) {
      DETAILS.forEach((d, i) => {
        const n = triangles(buildAlienGeometry(kind, d).merged);
        expect(n, `${kind} ${d}`).toBeLessThan(budget[kind][i]);
        expect(n, `${kind} ${d}`).toBeGreaterThan(1000);
      });
    }
  });

  it('only leg vertices follow the gait, and feet move furthest', () => {
    for (const kind of ALIEN_KINDS) {
      const { legsA, legsB, body } = buildAlienGeometry(kind);
      for (const g of [legsA, legsB]) {
        const rig = g.getAttribute('aRig'), pos = g.getAttribute('position');
        let low = 0;
        for (let i = 0; i < rig.count; i++) {
          expect(rig.getZ(i)).toBe(1);
          if (pos.getY(i) < 0.01) low = Math.max(low, rig.getX(i));
        }
        expect(low, kind).toBeCloseTo(1, 1);
      }
      const rig = body.getAttribute('aRig');
      for (let i = 0; i < rig.count; i++) expect(rig.getZ(i)).not.toBe(1);
    }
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

  it('keeps a foot on the ground through the whole stride', () => {
    const r = buildRanger();
    r.shield.removeFromParent();
    const low = (m: RangerModel) => {
      m.root.updateMatrixWorld(true);
      return Math.min(...[m.footL, m.footR].map((f) => new THREE.Box3().setFromObject(f, true).min.y));
    };
    for (let i = 0; i < 16; i++) {
      poseRanger(r, (i / 16) * Math.PI * 2, 1, 0);
      const y = low(r);
      expect(y, `phase ${i}`).toBeGreaterThan(-0.12);
      expect(y, `phase ${i}`).toBeLessThan(0.05);
    }
  });

  it('ranger and turret meshes are sound and within budget', () => {
    for (const [root, max] of [[buildRanger().root, 80000], [buildTurret().root, 15000]] as const) {
      let n = 0;
      root.traverse((o) => {
        const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!g?.getAttribute('aSurf')) return;
        expectSound(g, 'suit');
        n += triangles(g);
      });
      expect(n).toBeGreaterThan(5000);
      expect(n).toBeLessThan(max);
    }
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
