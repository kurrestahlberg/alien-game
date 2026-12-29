import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import { R } from './config';
import { advance, anyTangent, surfaceHeight, surfaceMatrix, surfaceNormal, surfaceRadius } from './sphere';
import { CRATERS, MAX_HEIGHT, MIN_HEIGHT, heightAt, sculpt } from './terrain';

/** Evenly spread directions (Fibonacci sphere). */
function* directions(count: number): Generator<Vector3> {
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count;
    const r = Math.sqrt(1 - y * y);
    const t = i * 2.399963229728653;
    yield new Vector3(r * Math.cos(t), y, r * Math.sin(t));
  }
}

describe('terrain', () => {
  it('is deterministic and does not depend on vector length', () => {
    for (const n of directions(200)) {
      const h = surfaceHeight(n);
      expect(surfaceHeight(n)).toBe(h);
      expect(heightAt(n.x * 17, n.y * 17, n.z * 17)).toBeCloseTo(h, 9);
      expect(surfaceRadius(n)).toBe(R + h);
    }
    expect(heightAt(0, 0, 0)).toBe(0);
  });

  it('stays strictly inside the stated relief, and is clearly not a ball', () => {
    let lo = Infinity, hi = -Infinity;
    for (const n of directions(40000)) {
      const h = surfaceHeight(n);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    // Reaching a bound would mean the terrain is being clamped flat.
    expect(lo).toBeGreaterThan(MIN_HEIGHT);
    expect(hi).toBeLessThan(MAX_HEIGHT);
    expect(hi - lo).toBeGreaterThan(4);
  });

  it('the lookup table follows the exact formula', () => {
    for (const n of directions(5000)) expect(Math.abs(surfaceHeight(n) - sculpt(n.x, n.y, n.z))).toBeLessThan(0.03);
  });

  it('is continuous: a small step is a small climb, also across cube-face seams', () => {
    for (const n of directions(3000)) {
      const m = n.clone();
      advance(m, anyTangent(n, new Vector3()), 0.05);
      expect(Math.abs(surfaceHeight(m) - surfaceHeight(n))).toBeLessThan(0.05);
    }
    const e = 1e-7;
    for (let t = -0.99; t < 1; t += 0.03) {
      for (const s of [-1, 1]) {
        expect(heightAt(1 + e, s, t)).toBeCloseTo(heightAt(1 - e, s, t), 4);
        expect(heightAt(1 + e, t, s)).toBeCloseTo(heightAt(1 - e, t, s), 4);
        expect(heightAt(t, 1 + e, s)).toBeCloseTo(heightAt(t, 1 - e, s), 4);
      }
    }
  });

  it('slopes stay walkable', () => {
    const slopes: number[] = [];
    const out = new Vector3();
    for (const n of directions(20000)) slopes.push((Math.acos(Math.min(1, surfaceNormal(n, out).dot(n))) * 180) / Math.PI);
    slopes.sort((a, b) => a - b);
    expect(slopes[Math.floor(slopes.length * 0.95)]).toBeLessThan(30);
    expect(slopes[slopes.length - 1]).toBeLessThan(42);
  });

  it('the broad craters are bowls with a raised rim', () => {
    for (const c of CRATERS.slice(0, 3)) {
      const n = new Vector3(...c.n);
      let rim = 0;
      for (let k = 0; k < 16; k++) {
        const m = n.clone();
        const d = anyTangent(n, new Vector3()).applyAxisAngle(n, (k / 16) * Math.PI * 2);
        advance(m, d, c.r);
        rim += surfaceHeight(m) / 16;
      }
      expect(rim - surfaceHeight(n)).toBeGreaterThan(1);
    }
  });

  it('things placed with surfaceMatrix follow the ground on a full lap', () => {
    const n = new Vector3(0, 1, 0);
    const d = new Vector3(0, 0, -1);
    const m = new Matrix4();
    const at = new Vector3();
    const heights = new Set<string>();
    for (let i = 0; i < 100; i++) {
      advance(n, d, (2 * Math.PI * R) / 100);
      at.setFromMatrixPosition(surfaceMatrix(m, n, d, 1.5));
      expect(at.length() - surfaceRadius(at)).toBeCloseTo(1.5, 6);
      heights.add(surfaceHeight(n).toFixed(1));
    }
    expect(heights.size).toBeGreaterThan(10);
  });
});
