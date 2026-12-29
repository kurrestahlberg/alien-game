import { describe, expect, it } from 'vitest';
import {
  ALIENS, ALIEN_KINDS, DURATION, PLAYER, POWERUPS, R, RANKS, WEAPONS, WEAPON_ORDER, rankFor,
} from './config';

const positive = (v: number, what: string) => {
  expect(Number.isFinite(v), `${what} is finite`).toBe(true);
  expect(v, what).toBeGreaterThan(0);
};

describe('config data invariants', () => {
  it('the rock and the player have positive finite stats', () => {
    positive(R, 'R');
    for (const [key, v] of Object.entries(PLAYER)) positive(v, `PLAYER.${key}`);
  });

  it('every alien entry matches its key and has sane stats', () => {
    expect(ALIEN_KINDS).toEqual(Object.keys(ALIENS));
    for (const [key, def] of Object.entries(ALIENS)) {
      expect(def.kind).toBe(key);
      for (const stat of ['hp', 'speed', 'radius', 'scale', 'score', 'cap'] as const) positive(def[stat], `${key}.${stat}`);
      expect(Number.isFinite(def.damage)).toBe(true);
      expect(def.damage).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(def.weight)).toBe(true);
      expect(def.weight).toBeGreaterThanOrEqual(0);
      expect(def.drop, `${key}.drop`).toBeGreaterThanOrEqual(0);
      expect(def.drop, `${key}.drop`).toBeLessThanOrEqual(1);
    }
  });

  it('wave 1 can spawn something and the boss is never drawn by weight', () => {
    expect(Object.values(ALIENS).some((a) => a.minWave <= 1 && a.weight > 0)).toBe(true);
    expect(ALIENS.boss.weight).toBe(0);
  });

  it('every weapon entry matches its key and has sane stats', () => {
    for (const [key, def] of Object.entries(WEAPONS)) {
      expect(def.id).toBe(key);
      for (const stat of ['rate', 'speed', 'life', 'pellets'] as const) positive(def[stat], `${key}.${stat}`);
      expect(Number.isFinite(def.damage)).toBe(true);
      expect(def.damage).toBeGreaterThanOrEqual(0);
      expect(def.spread).toBeGreaterThanOrEqual(0);
      expect(def.ammo).toBeGreaterThan(0);
    }
  });

  it('WEAPON_ORDER lists every weapon once, rifle first', () => {
    expect(WEAPON_ORDER[0]).toBe('rifle');
    expect(new Set(WEAPON_ORDER).size).toBe(WEAPON_ORDER.length);
    expect([...WEAPON_ORDER].sort()).toEqual(Object.keys(WEAPONS).sort());
  });

  it('only the rifle has infinite ammo', () => {
    for (const def of Object.values(WEAPONS)) expect(def.ammo === Infinity, def.id).toBe(def.id === 'rifle');
  });

  it('a lance bolt travels exactly one lap', () => {
    expect(WEAPONS.lance.life * WEAPONS.lance.speed).toBeCloseTo(2 * Math.PI * R, 6);
  });

  it('power-up weights and durations are positive', () => {
    for (const [key, def] of Object.entries(POWERUPS)) {
      positive(def.weight, `${key}.weight`);
      expect(def.label).not.toBe('');
      expect(def.toast).not.toBe('');
      // Pickup kinds share one namespace, so a power-up must not shadow a weapon.
      expect(Object.keys(WEAPONS)).not.toContain(key);
    }
    for (const [key, v] of Object.entries(DURATION)) positive(v, `DURATION.${key}`);
  });

  it('rank thresholds increase strictly from zero', () => {
    expect(RANKS[0][0]).toBe(0);
    for (let i = 1; i < RANKS.length; i++) expect(RANKS[i][0]).toBeGreaterThan(RANKS[i - 1][0]);
  });

  it('rankFor switches exactly at each threshold', () => {
    RANKS.forEach(([min, name], i) => {
      expect(rankFor(min)).toBe(name);
      if (i > 0) expect(rankFor(min - 1)).toBe(RANKS[i - 1][1]);
    });
    expect(rankFor(1e12)).toBe(RANKS[RANKS.length - 1][1]);
  });
});
