import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { POWERUPS, R, WEAPON_ORDER, type PickupKind } from './config';
import { surfaceNormal, surfaceRadius } from './sphere';
import { FlashLights, Gibs, P, Particles, Rings } from './fx';
import { Streaks, TRAIL_LIFE, Trails, trailAge, trailSpan } from './fx-beams';
import { heatAt, inferKind } from './fx-particles';
import { crestSize } from './fx-rings';
import { DECAL_GRID, PARTICLE_GRID, SPLAT, SPRITE, bloodTone, cellUv, decalAtlas, grainTexture, noise2, particleAtlas } from './fx-textures';
import { grenadeGeometry, pickupGeometry } from './fx-props';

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
const posOf = (p: Particles, i: number) => new THREE.Vector3().fromArray(p.pos, i * 3);
const alive = (p: Particles) => p.alpha.filter((a) => a > 0).length;

describe('Particles', () => {
  const at = new THREE.Vector3(0, R + 1, 0);

  it('moves by velocity * dt', () => {
    const p = new Particles(4);
    p.spawn(at, new THREE.Vector3(1, 2, -3), 1, 1, 1, 0.5, 10);
    p.update(0.1);
    expect(posOf(p, 0).distanceTo(new THREE.Vector3(0.1, R + 1.2, -0.3))).toBeLessThan(1e-4);
    expect(p.size[0]).toBeCloseTo(0.5, 5);
    expect(p.alpha[0]).toBe(1);
  });

  it('fades and grows over its life, then zeroes alpha and size', () => {
    const p = new Particles(4);
    p.spawn(at, new THREE.Vector3(), 1, 1, 1, 1, 1, 0, 0, 2);
    p.update(0.75);
    expect(p.alpha[0]).toBeCloseTo(0.5, 5);
    expect(p.size[0]).toBeCloseTo(2.5, 5);
    p.update(0.3);
    expect(p.alpha[0]).toBe(0);
    expect(p.size[0]).toBe(0);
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
    while (p.alpha[0] > 0 && ++steps < 120);
    expect(steps).toBeLessThan(120);
    expect(p.size[0]).toBe(0);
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
    expect(p.alpha[0]).toBe(1);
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
    expect(p.size[0]).toBe(0);
  });

  it('burst() spawns the requested count at the given height', () => {
    const p = new Particles(64);
    p.burst(up, 2, 20, 0xff8800, 5, 0.3, 1);
    for (let i = 0; i < 20; i++) expect(posOf(p, i).distanceTo(new THREE.Vector3(0, G + 2, 0))).toBeLessThan(1e-4);
    p.update(0.001);
    expect(alive(p)).toBe(20);
  });

  it('packs only the living into the instance buffer', () => {
    const p = new Particles(8);
    const geo = p.points.geometry as THREE.InstancedBufferGeometry;
    for (let i = 0; i < 4; i++) p.spawn(new THREE.Vector3(i, R + 1, 0), new THREE.Vector3(), 1, 1, 1, 1, i % 2 ? 10 : 0.05);
    p.update(0.1);
    expect(p.live).toBe(2);
    expect(geo.instanceCount).toBe(2);
    const a = geo.getAttribute('iPos');
    expect([a.getX(0), a.getX(1)]).toEqual([1, 3]);
    p.clear();
    expect(geo.instanceCount).toBe(0);
  });

  it('sparks bounce off the ground, blood does not', () => {
    const p = new Particles(2);
    const start = new THREE.Vector3(0, G + 0.3, 0);
    p.spawn(start, new THREE.Vector3(0, -6, 0), 1, 1, 1, 0.1, 5, 12, 0, 0, P.Spark);
    p.spawn(start, new THREE.Vector3(0, -6, 0), 1, 1, 1, 0.1, 5, 12, 0, 0, P.Blood);
    let rose = false;
    let last = Infinity;
    for (let i = 0; i < 20; i++) {
      p.update(1 / 60);
      if (p.alpha[0] > 0 && posOf(p, 0).length() > last) rose = true;
      last = posOf(p, 0).length();
    }
    expect(rose).toBe(true);
    expect(p.alpha[1]).toBe(0);
  });

  it('guesses a kind for callers that only give colour and gravity', () => {
    expect(inferKind(0.1, 0.07, 0.04, 9)).toBe(P.Dust);
    expect(inferKind(1.8, 0.8, 0.1, -3)).toBe(P.Flame);
    expect(inferKind(1, 0.4, 0.1, 14)).toBe(P.Spark);
    expect(inferKind(0.3, 0.9, 1.5, 0)).toBe(P.Glow);
  });

  it('fire cools with age and a fireball ends as cold smoke', () => {
    for (const k of [P.Flame, P.Fireball]) {
      for (let u = 0; u < 0.95; u += 0.1) expect(heatAt(k, u + 0.05)).toBeLessThanOrEqual(heatAt(k, u));
      expect(heatAt(k, 0)).toBeGreaterThan(1);
    }
    expect(heatAt(P.Fireball, 0.6)).toBe(0);
    expect(heatAt(P.Smoke, 0)).toBe(0);
  });

  it('explosions scale with the count multiplier, and small ones stay cheap', () => {
    const count = (k: number, small: boolean) => {
      const p = new Particles(400);
      p.explosion(up, 4, k, small);
      p.update(0.001);
      return p.live;
    };
    expect(count(0.5, false)).toBeLessThan(count(1, false) * 0.6);
    expect(count(1, true)).toBeLessThan(15);
  });

  it('blood flies the way the hit was going', () => {
    const p = new Particles(200);
    const dir = new THREE.Vector3(1, 0, 0);
    p.blood(up, 1, 200, 0xa01818, 6, 0.3, dir);
    p.update(0.1);
    let x = 0;
    for (let i = 0; i < 200; i++) x += p.pos[i * 3];
    expect(x / 200).toBeGreaterThan(0.05);
  });
});

describe('Gibs', () => {
  const matrixOf = (g: Gibs, i: number) => g.matrixAt(i, new THREE.Matrix4());
  const placeOf = (g: Gibs, i: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(g, i));
  const radiusOf = (g: Gibs, i: number) => placeOf(g, i).length();

  it('chunks fly, land on the surface and then stay put', () => {
    const g = new Gibs(16);
    g.spawn(up, 0.5, 8, 0x33aa22, 4);
    expect(g.count).toBe(8);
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
    expect(g.count).toBe(5);
    expect(g.meshes.reduce((n, m) => n + m.count, 0)).toBe(5);
    g.clear();
    expect(g.count).toBe(0);
    expect(g.meshes.every((m) => m.count === 0)).toBe(true);
    g.update(1 / 60);
    g.spawn(up, 0.5, 2, 0xffffff, 3);
    expect(g.count).toBe(2);
  });
});

describe('Gibs at rest', () => {
  it('lie with their thin axis along the ground normal', () => {
    const g = new Gibs(10);
    g.spawn(up, 0.5, 10, 0xa01818, 6);
    for (let i = 0; i < 400; i++) g.update(1 / 60);
    for (let i = 0; i < 10; i++) {
      const m = g.matrixAt(i, new THREE.Matrix4());
      const y = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize();
      const n = surfaceNormal(new THREE.Vector3().setFromMatrixPosition(m).normalize(), new THREE.Vector3());
      expect(y.dot(n)).toBeGreaterThan(0.999);
    }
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
    const a = m.geometry.getAttribute('aPos');
    return Array.from({ length: a.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(a, i));
  };
  /** Mean angle between the ring's crest and its centre direction. */
  const spread = (m: THREE.Mesh) => {
    const ps = points(m).filter((_, i) => i % 7 === 4);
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
    expect(early).toBeCloseTo(0.12, 2);
    rings.update(0.2);
    expect(spread(m)).toBeCloseTo(0.32, 2);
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
        expect(above).toBeLessThan(1.5);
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

  it('the shockwave stands taller than a blast and throws dust along its front', () => {
    expect(crestSize(1, true)).toBeGreaterThan(crestSize(1, false));
    const { rings } = make();
    rings.dust = new Particles(500);
    rings.spawn(up, 5, 10, 0xffffff);
    rings.update(0.1);
    rings.dust.update(0.001);
    expect(rings.dust.live).toBe(0);
    rings.clear();
    rings.spawn(up, Math.PI * R, 30, 0xffffff);
    for (let i = 0; i < 20; i++) rings.update(1 / 60);
    rings.dust.update(0.001);
    expect(rings.dust.live).toBeGreaterThan(10);
  });
});

describe('lance trails', () => {
  it('glow over the last stretch flown, oldest at the back', () => {
    const t = { angle: 3, rate: 2, spent: 0 };
    expect(trailSpan(t)[0]).toBeCloseTo(3 - 2 * TRAIL_LIFE, 6);
    expect(trailSpan(t)[1]).toBe(3);
    expect(trailAge(t, 3)).toBe(0);
    expect(trailAge(t, 2)).toBeCloseTo(0.5, 6);
    // Never reaches back past the muzzle; shrinks once the shot is over.
    expect(trailSpan({ angle: 0.1, rate: 2, spent: 0 })[0]).toBe(0);
    const [from, to] = trailSpan({ ...t, spent: TRAIL_LIFE });
    expect(from).toBe(to);
  });

  it('follow the terrain and die out after the shot', () => {
    const trails = new Trails();
    const t = trails.start(up, new THREE.Vector3(1, 0, 0), 1, 58);
    t.angle = 0.6;
    trails.render();
    expect(trails.mesh.visible).toBe(true);
    const a = trails.mesh.geometry.getAttribute('aPos');
    for (let i = 0; i < 194; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(a, i);
      expect(v.length() - surfaceRadius(v)).toBeCloseTo(1, 3);
    }
    trails.update(5);
    expect(t.active).toBe(true); // still flying
    t.flying = false;
    trails.update(TRAIL_LIFE + 0.01);
    trails.render();
    expect(t.active).toBe(false);
    expect(trails.mesh.visible).toBe(false);
  });

  it('the longest-spent trail gives way when all are busy', () => {
    const trails = new Trails();
    const all = trails.items.map(() => trails.start(up, new THREE.Vector3(1, 0, 0), 1, 58));
    expect(new Set(all).size).toBe(trails.items.length);
    all[2].spent = 0.5;
    expect(trails.start(up, new THREE.Vector3(1, 0, 0), 1, 58)).toBe(all[2]);
  });
});

describe('Streaks', () => {
  it('draws what was added this frame, up to its capacity', () => {
    const s = new Streaks(2);
    const c = new THREE.Color(1, 1, 1);
    s.begin();
    for (let i = 0; i < 3; i++) s.add(up, up, 0.2, 0.3, c);
    s.end();
    expect((s.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(2);
    s.begin();
    s.end();
    expect(s.mesh.visible).toBe(false);
  });
});

describe('textures', () => {
  const alphaIn = (t: THREE.DataTexture, grid: number, cell: number) => {
    const { data, width } = t.image as { data: Uint8Array; width: number };
    const n = width / grid;
    const [u, v] = cellUv(cell, grid);
    let sum = 0, edge = 0;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const a = data[((v * width + y) * width + u * width + x) * 4 + 3];
        sum += a;
        if (x === 0 || y === 0 || x === n - 1 || y === n - 1) edge += a;
      }
    }
    return { mean: sum / (n * n), edge };
  };

  it('cellUv walks the atlas row by row', () => {
    expect(cellUv(0, 4)).toEqual([0, 0]);
    expect(cellUv(3, 4)).toEqual([0.75, 0]);
    expect(cellUv(5, 4)).toEqual([0.25, 0.25]);
    expect(cellUv(15, 4)).toEqual([0.75, 0.75]);
  });

  it('sprites and splats fill their atlases without overlapping', () => {
    const used = Object.values(SPRITE).flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i));
    expect(used.sort((a, b) => a - b)).toEqual(Array.from({ length: PARTICLE_GRID ** 2 }, (_, i) => i));
    expect(Object.values(SPLAT).sort((a, b) => a - b)).toEqual([0, 4, 8, 12]);
  });

  it('every cell has something in it and a clear border', () => {
    for (const [t, grid] of [[particleAtlas(true), PARTICLE_GRID], [decalAtlas(true), DECAL_GRID]] as const) {
      for (let i = 0; i < grid * grid; i++) {
        const { mean, edge } = alphaIn(t, grid, i);
        expect(mean).toBeGreaterThan(2);
        expect(edge).toBe(0);
      }
    }
    expect(particleAtlas(true)).toBe(particleAtlas(true));
  });

  it('noise stays in range and repeats where asked', () => {
    for (let i = 0; i < 50; i++) {
      const x = i * 0.37, y = i * 0.73;
      expect(noise2(x, y, 8)).toBeGreaterThanOrEqual(0);
      expect(noise2(x, y, 8)).toBeLessThanOrEqual(1);
      expect(noise2(x + 8, y, 8)).toBeCloseTo(noise2(x, y, 8), 6);
    }
    expect(grainTexture().wrapS).toBe(THREE.RepeatWrapping);
  });

  it('blood keeps the hue of its alien but is darker', () => {
    const src = new THREE.Color(0x2f9a18);
    const c = bloodTone(src.clone());
    expect(c.g).toBeGreaterThan(c.r);
    expect(c.g).toBeGreaterThan(c.b);
    expect(c.g).toBeLessThan(src.g);
  });
});

describe('props', () => {
  const kinds = [...Object.keys(POWERUPS), ...WEAPON_ORDER] as PickupKind[];
  it.each(kinds)('%s is a compact model with colour and finish on every vertex', (kind) => {
    const g = pickupGeometry(kind, new THREE.Color(0xff8800));
    const n = g.getAttribute('position').count;
    expect(n).toBeGreaterThan(500);
    expect(n).toBeLessThan(40000);
    expect(g.getAttribute('color').count).toBe(n);
    expect(g.getAttribute('aFinish').count).toBe(n);
    expect(g.boundingSphere!.radius).toBeLessThan(0.75);
  });
  it('the grenade flies nose first along +Z', () => {
    const g = grenadeGeometry();
    g.computeBoundingBox();
    const s = g.boundingBox!.getSize(new THREE.Vector3());
    expect(s.z).toBeGreaterThan(s.x * 1.8);
  });
});
