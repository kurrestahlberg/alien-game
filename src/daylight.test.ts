import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DAY_LENGTH, Daylight, LEVEL, NOON_AT, SPIN_AXIS, SUN_DIR, daylightAt, elevation, skyTurn, sunAt } from './daylight';

const sun = new THREE.Vector3();
const height = (phase: number, p = NOON_AT) => elevation(p, sunAt(phase, sun));

describe('the turning sky', () => {
  it('is highest at phase 0, lowest at 0.5 and near the horizon in between', () => {
    for (let i = 1; i < 40; i++) {
      expect(height(i / 40)).toBeLessThan(height(0));
      if (i !== 20) expect(height(i / 40)).toBeGreaterThan(height(0.5));
    }
    expect(height(0)).toBeGreaterThan(0.8);
    expect(height(0.5)).toBeLessThan(-0.8);
    expect(Math.abs(height(0.25))).toBeLessThan(0.1);
    expect(Math.abs(height(0.75))).toBeLessThan(0.1);
  });

  it('keeps the sun a unit vector at a fixed angle to the axis', () => {
    for (let i = 0; i < 12; i++) {
      sunAt(i / 12, sun);
      expect(sun.length()).toBeCloseTo(1, 9);
      expect(sun.angleTo(SPIN_AXIS)).toBeCloseTo(SUN_DIR.angleTo(SPIN_AXIS), 9);
    }
  });

  it('repeats every turn and moves evenly', () => {
    expect(sunAt(1.3, new THREE.Vector3()).distanceTo(sunAt(0.3, sun))).toBeLessThan(1e-9);
    const q = new THREE.Quaternion(), r = new THREE.Quaternion();
    for (const a of [0, 0.31, 0.74]) expect(skyTurn(a, q).angleTo(skyTurn(a + 0.1, r))).toBeCloseTo(Math.PI * 0.2, 6);
  });

  it('gives most of the rock both day and night', () => {
    let both = 0;
    const p = new THREE.Vector3();
    for (let i = 0; i < 500; i++) {
      const y = 1 - (2 * (i + 0.5)) / 500, a = i * 2.39996;
      p.set(Math.cos(a) * Math.sqrt(1 - y * y), y, Math.sin(a) * Math.sqrt(1 - y * y));
      const e = Array.from({ length: 60 }, (_, k) => height(k / 60, p));
      if (daylightAt(Math.max(...e)) === 1 && daylightAt(Math.min(...e)) === 0) both++;
    }
    expect(both / 500).toBeGreaterThan(0.85);
  });
});

describe('daylight', () => {
  it('measures elevation at a point', () => {
    const up = new THREE.Vector3(0, 1, 0);
    expect(elevation(up, up)).toBe(1);
    expect(elevation(up, new THREE.Vector3(1, 0, 0))).toBe(0);
    expect(elevation(up, new THREE.Vector3(0, -1, 0))).toBe(-1);
  });

  it('never falls as the sun climbs, is 0 at night and 1 by day', () => {
    let last = 0;
    for (let e = -1; e <= 1; e += 0.01) {
      const d = daylightAt(e);
      expect(d).toBeGreaterThanOrEqual(last);
      last = d;
    }
    expect(daylightAt(-0.2)).toBe(0);
    expect(daylightAt(0.4)).toBe(1);
    expect(daylightAt(0)).toBeGreaterThan(0.05);
    expect(daylightAt(0)).toBeLessThan(0.5);
  });

  it('sets the levels for both ends of the day', () => {
    const d = new Daylight();
    d.setPhase(0, NOON_AT);
    for (const k of Object.keys(LEVEL) as (keyof typeof LEVEL)[]) expect(d.level[k]).toBeCloseTo(LEVEL[k][1], 9);
    d.setPhase(0.5, NOON_AT);
    for (const k of Object.keys(LEVEL) as (keyof typeof LEVEL)[]) expect(d.level[k]).toBeCloseTo(LEVEL[k][0], 9);
    expect(d.uniforms.floor.value).toBe(d.level.floor);
  });
});

describe('the clock', () => {
  it('turns once per DAY_LENGTH of game time, whatever the frame rate', () => {
    const a = new Daylight(), b = new Daylight();
    a.setPhase(0.9, NOON_AT);
    b.setPhase(0.9, NOON_AT);
    for (let i = 0; i < 600; i++) a.advance(DAY_LENGTH / 2400, NOON_AT);
    for (let i = 0; i < 50; i++) b.advance(DAY_LENGTH / 200, NOON_AT);
    expect(a.phase).toBeCloseTo(0.15, 6);
    expect(a.sun.distanceTo(b.sun)).toBeLessThan(1e-6);
    expect(a.sun.distanceTo(sunAt(0.15, sun))).toBeLessThan(1e-6);
  });

  it('stands still when no game time passes, as while paused', () => {
    const d = new Daylight();
    d.setPhase(0.4, NOON_AT);
    const before = d.sun.clone(), level = { ...d.level };
    for (let i = 0; i < 100; i++) d.advance(0, NOON_AT);
    expect(d.phase).toBeCloseTo(0.4, 12);
    expect(d.sun.equals(before)).toBe(true);
    expect(d.level).toEqual(level);
  });

  it('follows the ranger across the terminator smoothly', () => {
    const d = new Daylight();
    d.setPhase(0, NOON_AT);
    const night = NOON_AT.clone().negate();
    d.advance(1 / 60, night);
    expect(d.day).toBeGreaterThan(0.9);
    for (let i = 0; i < 240; i++) d.advance(1 / 60, night);
    expect(d.day).toBeLessThan(0.01);
  });
});
