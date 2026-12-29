import { describe, expect, it } from 'vitest';
import { R } from './config';
import { START_P, mulberry, placeBoulders, placeClusters } from './world';

/** The map as it shipped: [x, y, z, radius, height] of each obstacle. Looks may change; this may not. */
const MAP = [
  [-0.64542, -0.71798, 0.26065, 1.46608, 4],
  [0.86243, -0.49976, -0.08034, 1.78024, 2.31431],
  [0.78523, 0.10641, 0.60999, 1.89524, 2.46381],
  [0.76689, 0.60329, -0.21889, 1.58216, 4],
  [-0.30952, 0.29583, 0.90371, 1.23118, 1.60053],
  [-0.86382, 0.50369, 0.01075, 1.49093, 1.93821],
  [-0.72331, 0.59843, 0.34452, 1.61865, 4],
  [0.79984, 0.17827, -0.57313, 1.37269, 1.7845],
  [0.45526, 0.3193, 0.83113, 1.49922, 1.94899],
  [-0.22612, -0.10782, -0.96811, 1.7316, 4],
  [-0.2882, -0.69071, -0.66322, 1.80082, 2.34107],
  [-0.66184, 0.47508, -0.57988, 1.9618, 2.55034],
  [-0.47145, -0.2373, 0.84937, 1.70898, 4],
];
const CRYSTALS = [
  [-0.0556, 0.81178, 0.5813],
  [0.33921, -0.36135, -0.86854],
  [-0.53248, 0.39761, -0.74724],
  [-0.15625, -0.61591, -0.77216],
  [-0.56604, 0.45055, 0.69037],
  [0.52162, 0.47912, -0.70595],
  [-0.94001, -0.15976, -0.30143],
  [-0.09543, 0.89818, -0.42915],
  [0.77286, 0.63443, 0.01338],
  [0.66888, 0.51153, 0.53939],
  [-0.75351, -0.11494, 0.64731],
  [0.2361, 0.26604, 0.9346],
  [0.23979, -0.28769, 0.92722],
];

describe('landmarks', () => {
  const rnd = mulberry(1998);
  const boulders = placeBoulders(rnd);
  const clusters = placeClusters(boulders, rnd);

  it('obstacles stand where they always have, with the same collision sizes', () => {
    expect(boulders.map((b) => [...b.n.toArray(), b.r, b.h].map((x) => +x.toFixed(5)))).toEqual(MAP);
  });

  it('crystals grow where they always have', () => {
    expect(clusters.map((c) => c.n.toArray().map((x) => +x.toFixed(5)))).toEqual(CRYSTALS);
  });

  it('the start is clear and gaps are wide enough to pass', () => {
    for (const b of boulders) {
      expect(b.n.angleTo(START_P) * R).toBeGreaterThanOrEqual(6 + b.r);
      for (const o of boulders) if (o !== b) expect(b.n.angleTo(o.n) * R).toBeGreaterThanOrEqual(b.r + o.r + 3 - 1e-9);
    }
  });
});
