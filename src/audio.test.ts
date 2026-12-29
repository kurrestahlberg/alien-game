// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sfx } from './audio';

/** Records what was built, and rejects the values a real AudioParam would throw on. */
class Param {
  value = 0;
  private check(v: number, t: number) {
    if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) throw new RangeError(`bad automation ${v} @ ${t}`);
  }
  setValueAtTime(v: number, t: number) { this.check(v, t); this.value = v; }
  setTargetAtTime(v: number, t: number) { this.check(v, t); this.value = v; }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.check(v, t);
    if (v <= 0) throw new RangeError('exponential ramp target must be positive');
  }
}

class Node {
  gain = new Param();
  frequency = new Param();
  Q = new Param();
  type = '';
  buffer: unknown = null;
  loop = false;
  start = vi.fn();
  stop = vi.fn();
  connect<T>(to: T): T {
    if (!to) throw new TypeError('connect() needs a destination');
    return to;
  }
}

let contexts: FakeContext[] = [];
class FakeContext {
  currentTime = 1;
  sampleRate = 800;
  state = 'running';
  destination = new Node();
  nodes: Node[] = [];
  resume = vi.fn(async () => {});
  constructor() { contexts.push(this); }
  private make() { const n = new Node(); this.nodes.push(n); return n; }
  createGain() { return this.make(); }
  createDynamicsCompressor() { return this.make(); }
  createOscillator() { return this.make(); }
  createBiquadFilter() { return this.make(); }
  createBufferSource() { return this.make(); }
  createBuffer(_ch: number, len: number) {
    const data = new Float32Array(len);
    return { getChannelData: () => data };
  }
}

const install = (ctor: unknown) =>
  Object.defineProperty(window, 'AudioContext', { configurable: true, writable: true, value: ctor });

const SOUNDS: [string, (s: Sfx) => void][] = [
  ...['rifle', 'minigun', 'scatter', 'launcher', 'lance', 'turret', 'unknown'].map(
    (id): [string, (s: Sfx) => void] => [`shoot(${id})`, (s) => s.shoot(id)],
  ),
  ['flame on', (s) => s.flame(true)],
  ['flame off', (s) => s.flame(false)],
  ['explosion', (s) => s.explosion()],
  ['big explosion', (s) => s.explosion(3)],
  ['hit', (s) => s.hit()],
  ['squish', (s) => s.squish()],
  ['big squish', (s) => s.squish(true)],
  ['spit', (s) => s.spit()],
  ['hurt', (s) => s.hurt()],
  ['pickup', (s) => s.pickup()],
  ['dash', (s) => s.dash()],
  ['wave', (s) => s.wave()],
  ['nuke', (s) => s.nuke()],
  ['death', (s) => s.death()],
];

beforeEach(() => {
  localStorage.clear();
  contexts = [];
  install(undefined);
  // Keep the per-sound throttles from swallowing calls.
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 1000));
  vi.spyOn(Math, 'random').mockReturnValue(0.25);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Sfx without audio', () => {
  it('constructs without creating an AudioContext', () => {
    install(FakeContext);
    const s = new Sfx();
    expect(s.muted).toBe(false);
    expect(contexts).toHaveLength(0);
  });

  it('every sound method is a no-op before unlock()', () => {
    install(FakeContext);
    const s = new Sfx();
    for (const [name, play] of SOUNDS) expect(() => play(s), name).not.toThrow();
    expect(() => { s.music(true); s.music(false); }).not.toThrow();
    expect(contexts).toHaveLength(0);
  });

  it('unlock() is harmless when WebAudio is missing or refuses', () => {
    const s = new Sfx();
    expect(() => s.unlock()).not.toThrow();
    install(class { constructor() { throw new Error('blocked'); } });
    expect(() => s.unlock()).not.toThrow();
    expect(() => s.pickup()).not.toThrow();
  });

  it('toggleMute() flips and persists', () => {
    const s = new Sfx();
    expect(s.toggleMute()).toBe(true);
    expect(localStorage.getItem('lastrock.muted')).toBe('1');
    expect(new Sfx().muted).toBe(true);
    expect(s.toggleMute()).toBe(false);
    expect(localStorage.getItem('lastrock.muted')).toBe('0');
    expect(new Sfx().muted).toBe(false);
  });
});

describe('Sfx with a fake AudioContext', () => {
  const unlocked = () => {
    install(FakeContext);
    const s = new Sfx();
    s.unlock();
    return { s, ctx: contexts[0] };
  };

  it('unlock() builds the graph once and resumes a suspended context', () => {
    const { s, ctx } = unlocked();
    s.unlock();
    expect(contexts).toHaveLength(1);
    expect(ctx.resume).not.toHaveBeenCalled();
    ctx.state = 'suspended';
    s.unlock();
    expect(ctx.resume).toHaveBeenCalledOnce();
  });

  it.each(SOUNDS)('%s runs without throwing', (_name, play) => {
    const { s } = unlocked();
    expect(() => play(s)).not.toThrow();
  });

  it('a sound actually starts a source', () => {
    const { s, ctx } = unlocked();
    s.shoot('rifle');
    expect(ctx.nodes.some((n) => n.start.mock.calls.length > 0)).toBe(true);
  });

  it('throttles rapid repeats', () => {
    const { s, ctx } = unlocked();
    vi.spyOn(performance, 'now').mockReturnValue(1e6);
    s.hit();
    const built = ctx.nodes.length;
    s.hit();
    expect(ctx.nodes.length).toBe(built);
  });

  it('mute drives the master gain, including a mute saved earlier', () => {
    localStorage.setItem('lastrock.muted', '1');
    const { s, ctx } = unlocked();
    const master = ctx.nodes[0];
    expect(master.gain.value).toBe(0);
    s.toggleMute();
    expect(master.gain.value).toBeCloseTo(0.6, 10);
    s.toggleMute();
    expect(master.gain.value).toBe(0);
  });

  it('music schedules notes while on and stops its timer when off', () => {
    vi.useFakeTimers();
    const { s, ctx } = unlocked();
    s.intensity = 1;
    s.music(true);
    s.music(true); // idempotent
    expect(vi.getTimerCount()).toBe(1);
    const built = ctx.nodes.length;
    for (let i = 0; i < 40; i++) {
      ctx.currentTime += 0.06;
      vi.advanceTimersByTime(60);
    }
    expect(ctx.nodes.length).toBeGreaterThan(built);
    s.music(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
