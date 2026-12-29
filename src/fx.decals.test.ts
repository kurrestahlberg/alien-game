// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { R } from './config';
import { Decals } from './fx';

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

const matrixOf = (d: Decals, i: number) => {
  const m = new THREE.Matrix4();
  d.mesh.getMatrixAt(i, m);
  return m;
};
const originOf = (d: Decals, i: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(d, i));

describe('Decals', () => {
  it('lays a decal flat just above the surface along n', () => {
    const d = new Decals(4);
    expect(d.mesh.count).toBe(0);
    const n = new THREE.Vector3(1, 2, -2).normalize();
    d.add(n, 1.5, 0xff0000, 0.5);
    expect(d.mesh.count).toBe(1);
    expect(originOf(d, 0).distanceTo(n.clone().multiplyScalar(R + 0.03))).toBeLessThan(1e-4);
    const normal = new THREE.Vector3().setFromMatrixColumn(matrixOf(d, 0), 1);
    expect(normal.length()).toBeCloseTo(1.5, 4);
    expect(normal.normalize().dot(n)).toBeCloseTo(1, 5);
    const c = new THREE.Color();
    d.mesh.getColorAt(0, c);
    expect(c.r).toBeCloseTo(0.5, 5);
    expect(c.g).toBe(0);
  });

  it('caps the count at max and overwrites the oldest', () => {
    const d = new Decals(3);
    const dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0]].map((v) => new THREE.Vector3(...v));
    for (const n of dirs) d.add(n, 1, 0xffffff);
    expect(d.mesh.count).toBe(3);
    expect(originOf(d, 0).x).toBeCloseTo(-(R + 0.03), 4);
    expect(originOf(d, 1).y).toBeCloseTo(R + 0.03, 4);
  });

  it('clear() empties the buffer and restarts at the first slot', () => {
    const d = new Decals(3);
    d.add(new THREE.Vector3(1, 0, 0), 1, 0xffffff);
    d.add(new THREE.Vector3(0, 1, 0), 1, 0xffffff);
    d.clear();
    expect(d.mesh.count).toBe(0);
    d.add(new THREE.Vector3(0, 0, 1), 1, 0xffffff);
    expect(d.mesh.count).toBe(1);
    expect(originOf(d, 0).z).toBeCloseTo(R + 0.03, 4);
  });
});
