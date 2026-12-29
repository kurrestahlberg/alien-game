import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { R } from './config';
import { surfaceRadius } from './sphere';
import { FlashLights, Gibs, Particles, Rings } from './fx';

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

beforeEach(() => {
  vi.spyOn(Math, 'random').mockImplementation(mulberry32(1234));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const up = new THREE.Vector3(0, 1, 0);
/** Ground level at the pole, where most of these tests take place. */
const G = surfaceRadius(up);
const attr = (p: Particles, name: string) => p.points.geometry.getAttribute(name) as THREE.BufferAttribute;
const posOf = (p: Particles, i: number) => new THREE.Vector3().fromBufferAttribute(attr(p, 'position'), i);
const alive = (p: Particles) => {
  let n = 0;
  for (let i = 0; i < p.max; i++) if (attr(p, 'aAlpha').getX(i) > 0) n++;
  return n;
};

describe('Particles', () => {
  const at = new THREE.Vector3(0, R + 1, 0);

  it('moves by velocity * dt', () => {
    const p = new Particles(4);
    p.spawn(at, new THREE.Vector3(1, 2, -3), 1, 1, 1, 0.5, 10);
    p.update(0.1);
    expect(posOf(p, 0).distanceTo(new THREE.Vector3(0.1, R + 1.2, -0.3))).toBeLessThan(1e-4);
    expect(attr(p, 'aSize').getX(0)).toBeCloseTo(0.5, 5);
    expect(attr(p, 'aAlpha').getX(0)).toBe(1);
  });

  it('fades and grows over its life, then zeroes alpha and size', () => {
    const p = new Particles(4);
    p.spawn(at, new THREE.Vector3(), 1, 1, 1, 1, 1, 0, 0, 2);
    p.update(0.75);
    expect(attr(p, 'aAlpha').getX(0)).toBeCloseTo(0.5, 5);
    expect(attr(p, 'aSize').getX(0)).toBeCloseTo(2.5, 5);
    p.update(0.3);
    expect(attr(p, 'aAlpha').getX(0)).toBe(0);
    expect(attr(p, 'aSize').getX(0)).toBe(0);
  });

  it('gravity pulls toward the centre of the rock', () => {
    const p = new Particles(2);
    const side = new THREE.Vector3(R + 5, 0, 0);
    p.spawn(side, new THREE.Vector3(), 1, 1, 1, 1, 10, 10);
    p.update(0.1);
    // v = -g*dt along the radius, then x += v*dt
    expect(posOf(p, 0).x).toBeCloseTo(R + 5 - 0.1, 4);
    expect(posOf(p, 0).y).toBeCloseTo(0, 6);
  });

  it('kills a falling particle once it sinks below the surface', () => {
    const p = new Particles(2);
    p.spawn(new THREE.Vector3(0, G + 0.2, 0), new THREE.Vector3(), 1, 1, 1, 1, 100, 20);
    let steps = 0;
    do p.update(1 / 60);
    while (attr(p, 'aAlpha').getX(0) > 0 && ++steps < 120);
    expect(steps).toBeLessThan(120);
    expect(attr(p, 'aSize').getX(0)).toBe(0);
    const rest = posOf(p, 0);
    expect(rest.length()).toBeLessThan(surfaceRadius(rest));
    p.update(1 / 60);
    expect(posOf(p, 0).distanceTo(rest)).toBe(0);
  });

  it('does not kill a weightless particle below the surface', () => {
    const p = new Particles(2);
    p.spawn(new THREE.Vector3(0, R - 1, 0), new THREE.Vector3(), 1, 1, 1, 1, 10);
    p.update(0.1);
    p.update(0.1);
    expect(attr(p, 'aAlpha').getX(0)).toBe(1);
  });

  it('drag slows the particle', () => {
    const p = new Particles(2);
    p.spawn(at, new THREE.Vector3(10, 0, 0), 1, 1, 1, 1, 10, 0, 2);
    p.update(0.1);
    const first = posOf(p, 0).x;
    expect(first).toBeCloseTo(10 * 0.8 * 0.1, 4);
    p.update(0.1);
    expect(posOf(p, 0).x - first).toBeCloseTo(10 * 0.8 * 0.8 * 0.1, 4);
  });

  it('wraps around when spawning more than max', () => {
    const p = new Particles(3);
    for (let i = 0; i < 5; i++) p.spawn(new THREE.Vector3(i, R + 1, 0), new THREE.Vector3(), 1, 1, 1, 1, 10);
    p.update(0.01);
    expect(alive(p)).toBe(3);
    expect([0, 1, 2].map((i) => posOf(p, i).x)).toEqual([3, 4, 2]);
  });

  it('clear() hides everything, also after the next update', () => {
    const p = new Particles(4);
    p.spawn(at, new THREE.Vector3(), 1, 1, 1, 1, 10);
    p.update(0.01);
    p.clear();
    expect(alive(p)).toBe(0);
    p.update(0.01);
    expect(alive(p)).toBe(0);
    expect(attr(p, 'aSize').getX(0)).toBe(0);
  });

  it('burst() spawns the requested count at the given height', () => {
    const p = new Particles(64);
    p.burst(up, 2, 20, 0xff8800, 5, 0.3, 1);
    for (let i = 0; i < 20; i++) expect(posOf(p, i).distanceTo(new THREE.Vector3(0, G + 2, 0))).toBeLessThan(1e-4);
    p.update(0.001);
    expect(alive(p)).toBe(20);
  });

  it('setScale() sets the point-size uniform from viewport and fov', () => {
    const p = new Particles(1);
    p.setScale(800, 90);
    const mat = p.points.material as THREE.ShaderMaterial;
    expect(mat.uniforms.uScale.value).toBeCloseTo(400, 8);
  });
});

describe('Gibs', () => {
  const matrixOf = (g: Gibs, i: number) => {
    const m = new THREE.Matrix4();
    g.mesh.getMatrixAt(i, m);
    return m;
  };
  const placeOf = (g: Gibs, i: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(g, i));
  const radiusOf = (g: Gibs, i: number) => placeOf(g, i).length();

  it('chunks fly, land on the surface and then stay put', () => {
    const g = new Gibs(16);
    g.spawn(up, 0.5, 8, 0x33aa22, 4);
    expect(g.mesh.count).toBe(8);
    const before = matrixOf(g, 0);
    expect(radiusOf(g, 0)).toBeCloseTo(G + 0.5, 4);
    g.update(1 / 60);
    expect(matrixOf(g, 0).equals(before)).toBe(false);

    for (let i = 0; i < 300; i++) g.update(1 / 60);
    const landed = Array.from({ length: 8 }, (_, i) => matrixOf(g, i));
    for (let i = 0; i < 8; i++) expect(radiusOf(g, i)).toBeCloseTo(surfaceRadius(placeOf(g, i)) + 0.06, 3);
    g.update(1 / 60);
    landed.forEach((m, i) => expect(matrixOf(g, i).equals(m)).toBe(true));
  });

  it('caps the instance count at max and clear() empties it', () => {
    const g = new Gibs(5);
    g.spawn(up, 0.5, 4, 0xffffff, 3);
    g.spawn(up, 0.5, 4, 0xffffff, 3);
    expect(g.mesh.count).toBe(5);
    g.clear();
    expect(g.mesh.count).toBe(0);
    g.update(1 / 60);
    g.spawn(up, 0.5, 2, 0xffffff, 3);
    expect(g.mesh.count).toBe(2);
  });
});

describe('FlashLights', () => {
  it('places and colours a light, then decays it to zero', () => {
    const parent = new THREE.Group();
    const f = new FlashLights(parent, 2);
    expect(parent.children).toHaveLength(2);
    f.flash(up, 1, 0xff0000, 50);
    const l = f.lights[0];
    expect(l.position.distanceTo(new THREE.Vector3(0, G + 1, 0))).toBeLessThan(1e-8);
    expect(l.color.getHex()).toBe(0xff0000);
    let last = 50;
    for (let i = 0; i < 4; i++) {
      f.update(0.05);
      expect(l.intensity).toBeLessThan(last);
      last = l.intensity;
    }
    f.update(1);
    expect(l.intensity).toBe(0);
  });

  it('reuses lights round-robin', () => {
    const f = new FlashLights(new THREE.Group(), 2);
    f.flash(up, 1, 0xff0000, 1);
    f.flash(up, 1, 0x00ff00, 1);
    f.flash(up, 1, 0x0000ff, 1);
    expect(f.lights.map((l) => l.color.getHex())).toEqual([0x0000ff, 0x00ff00]);
  });

  it('tolerates having no lights', () => {
    const f = new FlashLights(new THREE.Group(), 0);
    expect(() => {
      f.flash(up, 1, 0xffffff, 1);
      f.update(0.1);
    }).not.toThrow();
  });
});

describe('Rings', () => {
  const make = (count = 1) => {
    const parent = new THREE.Group();
    const rings = new Rings(parent, count);
    return { rings, meshes: parent.children as THREE.Mesh[] };
  };
  const points = (m: THREE.Mesh) => {
    const a = m.geometry.getAttribute('position');
    return Array.from({ length: a.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(a, i));
  };
  /** Mean angle between the ring and its centre direction. */
  const spread = (m: THREE.Mesh) => {
    const ps = points(m);
    return ps.reduce((s, p) => s + p.angleTo(up), 0) / ps.length;
  };

  it('appears, expands and deactivates at its max angle', () => {
    const { rings, meshes } = make();
    const m = meshes[0];
    expect(m.visible).toBe(false);
    const speed = R; // 1 rad/s
    rings.spawn(up, R * 0.5, speed, 0xffffff);
    expect(m.visible).toBe(true);
    rings.update(0.1);
    const early = spread(m);
    expect(early).toBeCloseTo(0.12, 3);
    rings.update(0.2);
    expect(spread(m)).toBeCloseTo(0.32, 3);
    rings.update(0.15); // angle 0.47 < 0.5
    expect(m.visible).toBe(true);
    rings.update(0.05); // angle 0.52
    expect(m.visible).toBe(false);
  });

  it('clamps a whole-rock ring to half a turn', () => {
    const { rings, meshes } = make();
    rings.spawn(up, R * 100, R, 0xffffff);
    rings.update(Math.PI - 0.05); // just short of the antipode
    expect(meshes[0].visible).toBe(true);
    expect(spread(meshes[0])).toBeGreaterThan(Math.PI - 0.06);
    rings.update(0.05);
    expect(meshes[0].visible).toBe(false);
  });

  it('stays above the terrain all the way round the rock', () => {
    const { rings, meshes } = make();
    rings.spawn(new THREE.Vector3(1, 0.4, -0.3).normalize(), Math.PI * R, R, 0xffffff);
    for (let i = 0; i < 30; i++) {
      rings.update(0.1);
      for (const p of points(meshes[0])) {
        const above = p.length() - surfaceRadius(p);
        expect(above).toBeGreaterThan(0.1);
        expect(above).toBeLessThan(1.3);
      }
    }
  });

  it('uses a free ring first and clear() hides them all', () => {
    const { rings, meshes } = make(2);
    rings.spawn(up, 5, 1, 0xffffff);
    rings.spawn(up, 5, 1, 0xffffff);
    expect(meshes.map((m) => m.visible)).toEqual([true, true]);
    rings.clear();
    expect(meshes.map((m) => m.visible)).toEqual([false, false]);
    rings.update(0.1);
    expect(meshes.map((m) => m.visible)).toEqual([false, false]);
  });
});
