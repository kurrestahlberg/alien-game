import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { R } from './config';
import { advance, arcDist, rotateTangent, surfaceHeight, surfaceMatrix, tangentToward } from './sphere';

const start = () => ({ n: new Vector3(0, 1, 0), d: new Vector3(0, 0, 1) });

describe('sphere helpers', () => {
  it('advance keeps unit vectors orthogonal and moves the arc distance', () => {
    const { n, d } = start();
    const from = n.clone();
    advance(n, d, 5);
    expect(n.length()).toBeCloseTo(1, 10);
    expect(d.length()).toBeCloseTo(1, 10);
    expect(n.dot(d)).toBeCloseTo(0, 10);
    expect(arcDist(from, n)).toBeCloseTo(5, 8);
    expect(n.z).toBeGreaterThan(0);
  });

  it('advance carries an extra tangent along', () => {
    const { n, d } = start();
    const side = new Vector3(1, 0, 0);
    advance(n, d, 7, side);
    expect(side.length()).toBeCloseTo(1, 10);
    expect(side.dot(n)).toBeCloseTo(0, 10);
    expect(side.dot(d)).toBeCloseTo(0, 10);
  });

  it('a full lap returns to the start', () => {
    const { n, d } = start();
    for (let i = 0; i < 100; i++) advance(n, d, (2 * Math.PI * R) / 100);
    expect(n.distanceTo(new Vector3(0, 1, 0))).toBeLessThan(1e-8);
    expect(d.distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-8);
  });

  it('tangentToward follows the shortest path', () => {
    const from = new Vector3(0, 1, 0);
    const to = new Vector3(1, 0.3, -0.4).normalize();
    const dir = tangentToward(from, to, new Vector3());
    expect(dir.dot(from)).toBeCloseTo(0, 10);
    const n = from.clone();
    advance(n, dir, arcDist(from, to));
    expect(n.distanceTo(to)).toBeLessThan(1e-8);
  });

  it('arcDist covers zero, quarter and half turns', () => {
    const up = new Vector3(0, 1, 0);
    expect(arcDist(up, up)).toBe(0);
    expect(arcDist(up, new Vector3(1, 0, 0))).toBeCloseTo((Math.PI * R) / 2, 10);
    expect(arcDist(up, new Vector3(0, -1, 0))).toBeCloseTo(Math.PI * R, 10);
  });

  it('rotateTangent stays tangent', () => {
    const n = new Vector3(1, 2, 3).normalize();
    const d = tangentToward(n, new Vector3(0, 0, 1), new Vector3());
    const before = d.clone();
    rotateTangent(d, n, Math.PI / 2);
    expect(d.dot(n)).toBeCloseTo(0, 10);
    expect(d.length()).toBeCloseTo(1, 10);
    expect(d.dot(before)).toBeCloseTo(0, 10);
  });

  it('surfaceMatrix stands things on the terrain, upright along n', () => {
    const n = new Vector3(1, 1, 0).normalize();
    const fwd = tangentToward(n, new Vector3(0, 0, 1), new Vector3());
    const m = surfaceMatrix(new Matrix4(), n, fwd, 2, 3);
    const origin = new Vector3().applyMatrix4(m);
    expect(origin.distanceTo(n.clone().multiplyScalar(R + surfaceHeight(n) + 2))).toBeLessThan(1e-8);
    expect(new Vector3().setFromMatrixColumn(m, 1).normalize().dot(n)).toBeCloseTo(1, 10);
  });
});
