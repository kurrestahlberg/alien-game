import { Matrix4, Quaternion, Vector3 } from 'three';
import { R } from './config';
import { heightAt } from './terrain';

/**
 * Everything on the rock is stored as a unit vector `n` (its direction from the
 * centre, in the rock's own frame) plus, where needed, a unit tangent `fwd`.
 * Movement and distances are measured on the reference sphere of radius R; the
 * terrain only decides how far from the centre the ground is.
 */

const _ax = new Vector3();
const _q = new Quaternion();
const _x = new Vector3();
const _t1 = new Vector3();
const _t2 = new Vector3();

/** Ground height at `n`, in metres relative to R. */
export function surfaceHeight(n: Vector3): number {
  return heightAt(n.x, n.y, n.z);
}

/** Distance from the rock's centre to the ground at `n`. */
export function surfaceRadius(n: Vector3): number {
  return R + heightAt(n.x, n.y, n.z);
}

/** Terrain normal at `n`, from finite differences. */
export function surfaceNormal(n: Vector3, out: Vector3): Vector3 {
  const E = 0.25 / R;
  const h = surfaceHeight(n);
  anyTangent(n, _t1);
  _t2.crossVectors(n, _t1);
  const s1 = (heightAt(n.x + _t1.x * E, n.y + _t1.y * E, n.z + _t1.z * E) - heightAt(n.x - _t1.x * E, n.y - _t1.y * E, n.z - _t1.z * E)) / (2 * E * (R + h));
  const s2 = (heightAt(n.x + _t2.x * E, n.y + _t2.y * E, n.z + _t2.z * E) - heightAt(n.x - _t2.x * E, n.y - _t2.y * E, n.z - _t2.z * E)) / (2 * E * (R + h));
  return out.copy(n).addScaledVector(_t1, -s1).addScaledVector(_t2, -s2).normalize();
}

/** Move `n` along the great circle in tangent direction `d` by `dist` metres, carrying `d` (and any `extra` tangents) along. */
export function advance(n: Vector3, d: Vector3, dist: number, extra?: Vector3): void {
  _ax.crossVectors(n, d);
  if (_ax.lengthSq() < 1e-10) return;
  _ax.normalize();
  _q.setFromAxisAngle(_ax, dist / R);
  n.applyQuaternion(_q).normalize();
  d.applyQuaternion(_q);
  toTangent(d, n);
  if (extra) {
    extra.applyQuaternion(_q);
    toTangent(extra, n);
  }
}

/** Project `v` onto the tangent plane at `n` and normalise it (in place). */
export function toTangent(v: Vector3, n: Vector3): Vector3 {
  v.addScaledVector(n, -v.dot(n));
  const l = v.length();
  if (l < 1e-6) return anyTangent(n, v);
  return v.divideScalar(l);
}

/** Unit tangent at `from` pointing along the shortest path to `to`. */
export function tangentToward(from: Vector3, to: Vector3, out: Vector3): Vector3 {
  out.copy(to);
  return toTangent(out, from);
}

export function anyTangent(n: Vector3, out: Vector3): Vector3 {
  if (Math.abs(n.y) < 0.9) out.set(0, 1, 0);
  else out.set(1, 0, 0);
  out.addScaledVector(n, -out.dot(n));
  return out.normalize();
}

/** Surface distance in metres between two unit vectors. */
export function arcDist(a: Vector3, b: Vector3): number {
  return R * Math.acos(Math.min(1, Math.max(-1, a.dot(b))));
}

/** Straight-line distance in metres; cheap and accurate for nearby points. */
export function chordDist(a: Vector3, b: Vector3): number {
  return R * a.distanceTo(b);
}

export function randomUnit(out: Vector3): Vector3 {
  const u = Math.random() * 2 - 1;
  const t = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

/** Rotate tangent `d` about the surface normal `n` by `angle` radians (in place). */
export function rotateTangent(d: Vector3, n: Vector3, angle: number): Vector3 {
  _x.crossVectors(n, d);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return d.multiplyScalar(c).addScaledVector(_x, s).normalize();
}

/**
 * Build a transform for something standing on the rock: +Y along the normal,
 * +Z along `fwd`, positioned `height` metres above the local ground.
 */
export function surfaceMatrix(out: Matrix4, n: Vector3, fwd: Vector3, height: number, scale = 1): Matrix4 {
  _x.crossVectors(n, fwd).normalize();
  const e = out.elements;
  const r = surfaceRadius(n) + height;
  e[0] = _x.x * scale; e[1] = _x.y * scale; e[2] = _x.z * scale; e[3] = 0;
  e[4] = n.x * scale; e[5] = n.y * scale; e[6] = n.z * scale; e[7] = 0;
  e[8] = fwd.x * scale; e[9] = fwd.y * scale; e[10] = fwd.z * scale; e[11] = 0;
  e[12] = n.x * r; e[13] = n.y * r; e[14] = n.z * r; e[15] = 1;
  return out;
}
