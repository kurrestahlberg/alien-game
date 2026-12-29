import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { R } from './config';
import { surfaceNormal, surfaceRadius } from './sphere';
import { CRATERS } from './terrain';
import { RELIEF, crystalGeometry, cubeSphere, openness, shadowProxy, spikeGeometry, spireGeometry, stoneGeometry, terrainGeometry, type GroundPaint } from './world-geometry';

const plain: GroundPaint = {
  color: (_n, _h, _s, _o, out) => (out.setRGB(0.2, 0.2, 0.2), 0.5),
  glow: (_n, out) => void out.setRGB(0, 0, 0),
  crack: (_n, out) => void out.setRGB(0, 0, 0),
  shade: () => 1,
};
const rnd = (seed = 1) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const at = (g: THREE.BufferGeometry, name: string, i: number) => new THREE.Vector3().fromBufferAttribute(g.getAttribute(name), i);

/** Every edge of a closed surface belongs to exactly two triangles, once in each direction. */
function holes(g: THREE.BufferGeometry): number {
  const index = g.getIndex()!;
  const edges = new Set<string>();
  for (let i = 0; i < index.count; i += 3) {
    const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    for (let k = 0; k < 3; k++) edges.add(`${t[k]}>${t[(k + 1) % 3]}`);
  }
  return [...edges].filter((e) => !edges.has(e.split('>').reverse().join('>'))).length;
}
const finite = (g: THREE.BufferGeometry) => Object.values(g.attributes).every((a) => Array.from(a.array).every(Number.isFinite));

describe('cubeSphere', () => {
  it('is a closed unit sphere that faces outward', () => {
    const g = cubeSphere(8);
    expect(g.getAttribute('position').count).toBe(6 * 8 * 8 + 2);
    expect(holes(g)).toBe(0);
    g.computeVertexNormals();
    for (let i = 0; i < g.getAttribute('position').count; i++) {
      expect(at(g, 'position', i).length()).toBeCloseTo(1, 6);
      expect(at(g, 'normal', i).dot(at(g, 'position', i))).toBeGreaterThan(0.97);
    }
  });
});

describe('ground mesh', () => {
  const g = terrainGeometry(48, plain);

  it('follows the walkable surface and never rises above it', () => {
    for (let i = 0; i < g.getAttribute('position').count; i++) {
      const p = at(g, 'position', i);
      const gap = surfaceRadius(p) - p.length();
      expect(gap).toBeGreaterThan(-1e-4);
      expect(gap).toBeLessThan(RELIEF + 1e-4);
    }
  });

  it('is smooth-shaded: normals agree with the terrain and turn gently between neighbours', () => {
    expect(finite(g)).toBe(true);
    const index = g.getIndex()!;
    const n = new THREE.Vector3();
    for (let i = 0; i < index.count; i += 3) {
      const a = at(g, 'normal', index.getX(i)), b = at(g, 'normal', index.getX(i + 1));
      expect(a.length()).toBeCloseTo(1, 4);
      expect(a.angleTo(b)).toBeLessThan(0.45);
    }
    for (let i = 0; i < g.getAttribute('position').count; i += 7) expect(at(g, 'normal', i).angleTo(surfaceNormal(at(g, 'position', i).normalize(), n))).toBeLessThan(0.25);
  });

  it('the shadow stand-in stays below the ground it stands in for', () => {
    const proxy = shadowProxy(20);
    for (let i = 0; i < proxy.getAttribute('position').count; i++) {
      const p = at(proxy, 'position', i);
      expect(p.length()).toBeLessThan(surfaceRadius(p));
    }
  });

  it('crater floors see less sky than their rims', () => {
    const c = CRATERS[0];
    const floor = new THREE.Vector3(...c.n);
    const side = new THREE.Vector3(1, 0, 0).cross(floor).normalize();
    const rim = floor.clone().applyAxisAngle(side, c.r / R);
    expect(openness(floor)).toBeLessThan(openness(rim));
    expect(openness(floor)).toBeGreaterThan(0.4);
  });
});

describe('stones', () => {
  it('boulders are closed, outward-facing and close to the size they collide with', () => {
    for (let seed = 1; seed < 20; seed++) {
      const g = stoneGeometry(10, rnd(seed * 991));
      expect(holes(g)).toBe(0);
      expect(finite(g)).toBe(true);
      let sum = 0;
      const count = g.getAttribute('position').count;
      for (let i = 0; i < count; i++) {
        const p = at(g, 'position', i);
        sum += p.length();
        expect(p.length()).toBeGreaterThan(0.6);
        expect(p.length()).toBeLessThan(1.2);
      }
      expect(sum / count).toBeGreaterThan(0.8);
      expect(sum / count).toBeLessThan(1.02);
    }
  });

  it('spikes face outward and taper to a point', () => {
    const g = spikeGeometry(0.8, 5, 20, 30, 3);
    let outward = 0;
    const count = g.getAttribute('position').count;
    for (let i = 0; i < count; i++) {
      const p = at(g, 'position', i), n = at(g, 'normal', i);
      if (n.x * p.x + n.z * p.z > 0) outward++;
    }
    expect(outward / count).toBeGreaterThan(0.85);
    expect(at(g, 'position', count - 1).y).toBeGreaterThan(5);
  });

  it('spires stand on their collision circle', () => {
    for (let seed = 1; seed < 12; seed++) {
      const r = 1.5;
      const g = spireGeometry(r, rnd(seed * 77), 1);
      expect(finite(g)).toBe(true);
      // Where a shot or a ranger would touch them, just above the ground (their feet are sunk 0.6 m).
      for (let i = 0; i < g.getAttribute('position').count; i++) {
        const p = at(g, 'position', i);
        if (p.y > 0.6 && p.y < 1.4) expect(Math.hypot(p.x, p.z)).toBeLessThan(r * 1.45);
      }
    }
  });

  it('crystals have flat outward faces', () => {
    const g = crystalGeometry();
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i += 3) {
      const mid = at(g, 'position', i).add(at(g, 'position', i + 1)).add(at(g, 'position', i + 2)).divideScalar(3);
      const n = at(g, 'normal', i);
      expect(at(g, 'normal', i + 1).distanceTo(n)).toBeLessThan(1e-5);
      expect(n.x * mid.x + n.z * mid.z).toBeGreaterThan(0);
    }
  });
});
