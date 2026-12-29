const MUTE_KEY = 'lastrock.muted';
function storedMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

/** All sound is synthesised with WebAudio; there are no audio files. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private noise!: AudioBuffer;
  private flameGain: GainNode | null = null;
  private lastPlayed: Record<string, number> = {};
  muted = storedMuted();
  intensity = 0;
  private musicOn = false;
  private step = 0;
  private nextStep = 0;
  private timer: number | null = null;

  /** Must be called from a user gesture. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.6;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0.5;
    this.musicGain.connect(this.master);
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      /* storage unavailable: the setting just does not persist */
    }
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.6, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  private throttle(key: string, gap: number): boolean {
    const now = performance.now();
    if (now - (this.lastPlayed[key] ?? 0) < gap) return false;
    this.lastPlayed[key] = now;
    return true;
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, when = 0, dest?: AudioNode): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g).connect(dest ?? this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, vol: number, f0: number, f1: number, type: BiquadFilterType = 'lowpass', when = 0, dest?: AudioNode): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + when;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f).connect(g).connect(dest ?? this.master);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.02);
  }

  shoot(id: string): void {
    switch (id) {
      case 'rifle':
        this.tone('sawtooth', 880, 180, 0.09, 0.16);
        this.burst(0.05, 0.12, 5000, 800, 'bandpass');
        break;
      case 'minigun':
        if (!this.throttle('mg', 40)) return;
        this.tone('square', 300, 90, 0.05, 0.13);
        this.burst(0.04, 0.14, 3500, 900, 'bandpass');
        break;
      case 'scatter':
        this.burst(0.22, 0.5, 2600, 200);
        this.tone('square', 160, 50, 0.16, 0.3);
        break;
      case 'launcher':
        this.tone('sine', 220, 70, 0.2, 0.4);
        this.burst(0.1, 0.2, 900, 200);
        break;
      case 'lance':
        this.tone('sawtooth', 140, 1800, 0.35, 0.22);
        this.tone('sine', 1800, 300, 0.5, 0.16, 0.05);
        break;
      case 'turret':
        if (!this.throttle('tr', 60)) return;
        this.tone('square', 520, 200, 0.05, 0.07);
        break;
    }
  }

  flame(on: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.flameGain) {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 700;
      f.Q.value = 0.4;
      this.flameGain = ctx.createGain();
      this.flameGain.gain.value = 0;
      s.connect(f).connect(this.flameGain).connect(this.master);
      s.start();
    }
    this.flameGain.gain.setTargetAtTime(on ? 0.35 : 0, ctx.currentTime, 0.05);
  }

  explosion(size = 1): void {
    if (!this.throttle('ex', 50)) return;
    this.burst(0.5 + size * 0.35, Math.min(0.9, 0.45 + size * 0.15), 1400, 60);
    this.tone('sine', 120, 28, 0.4 + size * 0.25, 0.6);
  }

  hit(): void {
    if (!this.throttle('hit', 45)) return;
    this.burst(0.04, 0.1, 2400, 1200, 'bandpass');
  }

  squish(big = false): void {
    if (!this.throttle('sq', 35)) return;
    const f = big ? 220 : 500 + Math.random() * 500;
    this.tone('sawtooth', f, f * 0.25, big ? 0.4 : 0.14, big ? 0.3 : 0.12);
    this.burst(big ? 0.3 : 0.1, big ? 0.3 : 0.14, 1800, 300);
  }

  spit(): void {
    this.tone('sine', 700, 200, 0.18, 0.12);
  }

  hurt(): void {
    if (!this.throttle('hurt', 120)) return;
    this.tone('square', 190, 70, 0.22, 0.3);
    this.burst(0.12, 0.25, 800, 200);
  }

  pickup(): void {
    this.tone('triangle', 660, 660, 0.09, 0.22);
    this.tone('triangle', 990, 990, 0.09, 0.22, 0.08);
    this.tone('triangle', 1320, 1320, 0.16, 0.22, 0.16);
  }

  dash(): void {
    this.burst(0.2, 0.22, 500, 4000, 'bandpass');
  }

  wave(): void {
    this.tone('sawtooth', 110, 110, 0.5, 0.2);
    this.tone('sawtooth', 165, 165, 0.5, 0.16, 0.12);
    this.tone('sawtooth', 220, 220, 0.8, 0.16, 0.24);
  }

  nuke(): void {
    this.burst(2.2, 0.9, 3000, 40);
    this.tone('sine', 200, 24, 2, 0.8);
  }

  death(): void {
    this.tone('sawtooth', 300, 30, 1.4, 0.4);
    this.burst(1.2, 0.5, 1000, 50);
  }

  /** A sparse, grinding sequencer loop whose density follows `intensity` (0..1). */
  music(on: boolean): void {
    if (!this.ctx || on === this.musicOn) return;
    this.musicOn = on;
    if (on) {
      this.nextStep = this.ctx.currentTime + 0.1;
      this.timer = window.setInterval(() => this.schedule(), 60);
    } else if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private schedule(): void {
    const ctx = this.ctx!;
    const stepDur = 60 / (112 + this.intensity * 28) / 4;
    const bass = [41.2, 0, 41.2, 41.2, 0, 41.2, 49, 0, 41.2, 0, 41.2, 55, 0, 46.25, 0, 36.7];
    while (this.nextStep < ctx.currentTime + 0.15) {
      const s = this.step % 16;
      const when = this.nextStep - ctx.currentTime;
      if (s % 4 === 0) this.tone('sine', 140, 38, 0.16, 0.7, when, this.musicGain);
      if (this.intensity > 0.25 && s % 8 === 4) this.burst(0.12, 0.3, 2400, 600, 'bandpass', when, this.musicGain);
      if (this.intensity > 0.5 && s % 2 === 1) this.burst(0.03, 0.1, 8000, 6000, 'highpass', when, this.musicGain);
      const f = bass[s];
      if (f) {
        const t = ctx.currentTime + when;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f * 2;
        const flt = ctx.createBiquadFilter();
        flt.type = 'lowpass';
        flt.frequency.setValueAtTime(300 + this.intensity * 900, t);
        flt.frequency.exponentialRampToValueAtTime(120, t + stepDur * 0.9);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.32, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + stepDur * 0.95);
        o.connect(flt).connect(g).connect(this.musicGain);
        o.start(t);
        o.stop(t + stepDur);
      }
      this.step++;
      this.nextStep += stepDur;
    }
  }
}
