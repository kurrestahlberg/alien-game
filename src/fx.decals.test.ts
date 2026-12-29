// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { R } from './config';
import { Decals } from './fx';
import { surfaceRadius } from './sphere';
import { CRATERS } from './terrain';

// happy-dom has no canvas 2D context; splatTexture() only needs these calls.
beforeEach(() => {
  const ctx = { fillStyle: '', beginPath() {}, arc() {}, fill() {} };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  let k = 0;
  vi.spyOn(Math, 'random').mockImplementation(() => (k = (k + 0.618034) % 1));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const CELLS_INDEX = 4 * 4 * 6;
const VERTS = 5 * 5;
/** Vertices of splat `i`; index 12 is its centre. */
const vertsOf = (d: Decals, i: number) => {
  const a = d.mesh.geometry.getAttribute('position');
  return Array.from({ length: VERTS }, (_, k) => new THREE.Vector3().fromBufferAttribute(a, i * VERTS + k));
};
const dirOf = (d: Decals, i: number) => vertsOf(d, i)[12].normalize();

describe('Decals', () => {
  it('drapes a splat over the terrain, just above the ground everywhere', () => {
    const d = new Decals(4);
    expect(d.count).toBe(0);
    // A hillside, a crater wall and flat-ish ground.
    const spots = [[1, 2, -2], [...CRATERS[0].n], [-0.9, 0.3, -0.32], [0.6, -0.1, -0.78]];
    for (const s of spots) d.add(new THREE.Vector3(...(s as [number, number, number])).normalize(), 2, 0xff0000, 0.5);
    expect(d.count).toBe(4);
    for (let i = 0; i < 4; i++) {
      for (const v of vertsOf(d, i)) expect(v.length() - surfaceRadius(v)).toBeCloseTo(0.05, 3);
    }
    const c = d.mesh.geometry.getAttribute('color');
    expect(c.getX(0)).toBeCloseTo(0.5, 5);
    expect(c.getY(0)).toBe(0);
  });

  it('covers the requested size, centred on n', () => {
    const d = new Decals(1);
    const n = new THREE.Vector3(1, 2, -2).normalize();
    d.add(n, 1.5, 0xffffff);
    expect(dirOf(d, 0).distanceTo(n)).toBeLessThan(1e-6);
    const v = vertsOf(d, 0);
    expect(R * v[10].angleTo(v[14])).toBeCloseTo(3, 1);
  });

  it('caps the count at max and overwrites the oldest', () => {
    const d = new Decals(3);
    const dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0]].map((v) => new THREE.Vector3(...v));
    for (const n of dirs) d.add(n, 1, 0xffffff);
    expect(d.count).toBe(3);
    expect(d.mesh.geometry.drawRange.count).toBe(3 * CELLS_INDEX);
    expect(dirOf(d, 0).x).toBeCloseTo(-1, 5);
    expect(dirOf(d, 1).y).toBeCloseTo(1, 5);
  });

  it('clear() empties the buffer and restarts at the first slot', () => {
    const d = new Decals(3);
    d.add(new THREE.Vector3(1, 0, 0), 1, 0xffffff);
    d.add(new THREE.Vector3(0, 1, 0), 1, 0xffffff);
    d.clear();
    expect(d.mesh.geometry.drawRange.count).toBe(0);
    d.add(new THREE.Vector3(0, 0, 1), 1, 0xffffff);
    expect(d.count).toBe(1);
    expect(dirOf(d, 0).z).toBeCloseTo(1, 5);
  });
});
