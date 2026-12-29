import * as THREE from 'three';
import { Sfx } from './audio';
import { botFrame, emptyFrame } from './bot';
import { ALIENS, ALIEN_KINDS, DURATION, PLAYER, POWERUPS, R, WEAPONS, WEAPON_ORDER, rankFor, type AlienKind, type PickupKind, type PowerId, type WeaponId } from './config';
import { P } from './fx';
import { MORNING, daylight } from './daylight';
import { Hud } from './hud';
import type { Buff, HudApi, HudState, RadarBlip, Screen } from './hudapi';
import { Input, type InputFrame } from './input';
import { poseRanger } from './models';
import { Pickups, isWeapon } from './pickups';
import { Projectiles } from './projectiles';
import { advance, anyTangent, chordDist, rotateTangent, surfaceHeight, surfaceRadius, tangentToward, toTangent } from './sphere';
import { Stage, type Quality } from './stage';
import { Swarm, type Alien } from './swarm';
import { Turrets } from './turrets';
import { START_F, START_P, insideBoulder, pushOut, randomAround } from './world';

type BuffId = 'shield' | 'explosive' | 'overdrive' | 'speed';
const BUFF_IDS: BuffId[] = ['shield', 'explosive', 'overdrive', 'speed'];

const FLAME_RANGE = 6.5;
const FLAME_ARC = Math.cos(0.38);
const FLAME_AMMO = 12;
const NUKE_TIME = 1.6;
const BREATHER = 3;
const DEATH_DELAY = 1.2;
const RADAR: Record<AlienKind, [color: string, size: number]> = {
  crawler: ['#9d3', 2.4],
  skitter: ['#d6f', 2],
  spitter: ['#3fc', 2.8],
  bloater: ['#fa3', 3.2],
  brute: ['#f44', 4.5],
  boss: ['#ff4', 6.5],
};

const _d = new THREE.Vector3();
const _r = new THREE.Vector3();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

const css = (c: number) => '#' + c.toString(16).padStart(6, '0');

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: settings simply do not persist */
  }
}

export class Game {
  readonly stage: Stage;
  readonly sfx = new Sfx();
  readonly swarm: Swarm;
  readonly projectiles: Projectiles;
  readonly pickups: Pickups;
  readonly turrets: Turrets;

  /** ranger position (unit) and facing (unit tangent), in the rock's frame */
  readonly p = START_P.clone();
  readonly f = START_F.clone();
  state: Screen = 'title';
  readonly maxHp = PLAYER.maxHp;
  hp: number = PLAYER.maxHp;
  dead = false;
  wave = 1;
  time = 0;
  score = 0;
  kills = 0;
  mult = 1;
  weapon: WeaponId = 'rifle';
  readonly ammo = {} as Record<WeaponId, number>;
  readonly buffs: Record<BuffId, number> = { shield: 0, explosive: 0, overdrive: 0, speed: 0 };
  /** counters and timings for tests */
  readonly debug = { collected: 0, damageTaken: 0, updateMs: 0, updateMaxMs: 0, frames: 0 };

  private hud: HudApi;
  private input: Input;
  private readonly autoplay: boolean;
  private readonly god: boolean;
  private readonly startWave: number;
  private readonly bot = emptyFrame();
  private best = Number(readStore('phobos.best')) || 0;

  private last = 0;
  private stateAt = 0;
  private wasLocked = false;
  private pointer = '';
  private touchShown: boolean | null = null;

  private fireCd = 0;
  private flaming = false;
  private flameDebt = 0;
  private recoil = 0;
  private stride = 0;
  private lean = 0;
  private dashT = 0;
  private dashCd = 0;
  private invuln = 0;
  private readonly dashDir = new THREE.Vector3();
  private deadFor = 0;
  private sinceKill = 0;

  private toSpawn = 0;
  private bossesToSpawn = 0;
  private spawnCd = 0;
  private breather = 0;

  private nukes: { id: number; n: THREE.Vector3; angle: number }[] = [];
  private nukeSeq = 0;
  private radarCd = 0;
  private readonly blips: RadarBlip[] = [];
  private readonly buffViews: Record<BuffId, Buff>;
  private readonly hudState: HudState;

  constructor(canvas: HTMLCanvasElement, touchLayer: HTMLElement) {
    const q = new URLSearchParams(location.search);
    this.autoplay = q.has('autoplay');
    this.god = q.has('god');
    this.startWave = Math.max(1, Math.floor(Number(q.get('wave'))) || 1);

    this.stage = new Stage(canvas);
    this.swarm = new Swarm(this, this.stage.world);
    this.projectiles = new Projectiles(this, this.stage.world);
    this.pickups = new Pickups(this, this.stage.world);
    this.turrets = new Turrets(this, this.stage.world);
    this.input = new Input(canvas, touchLayer);

    const view = (id: BuffId): Buff => ({ id, label: POWERUPS[id].label, t: 0, max: DURATION[id], color: css(POWERUPS[id].color) });
    this.buffViews = { shield: view('shield'), explosive: view('explosive'), overdrive: view('overdrive'), speed: view('speed') };
    this.resetAmmo();
    this.hudState = { hp: 0, maxHp: this.maxHp, score: 0, mult: 1, kills: 0, wave: 1, best: this.best, weapon: 'rifle', ammo: this.ammo, buffs: [], dash: 1, boss: null, alive: 0 };

    const hud = new Hud();
    this.hud = hud;
    hud.callbacks = {
      onStart: () => this.state !== 'playing' && this.start(),
      onResume: () => this.state === 'paused' && this.resume(),
      onQuit: () => this.state !== 'playing' && this.toTitle(),
      onToggleQuality: () => this.setQuality(this.stage.quality === 'high' ? 'low' : 'high'),
      onToggleMute: () => this.toggleMute(),
    };
    const saved = readStore('phobos.quality');
    this.setQuality(saved === 'high' || saved === 'low' ? saved : this.input.isTouch ? 'low' : 'high', false);
    hud.setMuted(this.sfx.muted);

    addEventListener('pointerdown', (e) => (this.pointer = e.pointerType), true);
    // Browsers may refuse to re-capture the mouse right after Esc; a click during play tries again.
    addEventListener('mousedown', () => {
      if (this.state === 'playing' && !this.input.locked) this.lock();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });

    this.toTitle();
    if (this.autoplay) this.start();
    this.stage.renderer.setAnimationLoop((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- state

  private setState(s: Screen): void {
    this.state = s;
    this.stateAt = performance.now();
    this.hud.showScreen(s);
    if (s !== 'playing') {
      this.stopFlame();
      this.input.releaseLock();
      this.touchShown = null;
    }
  }

  private lock(): void {
    if (this.pointer !== 'touch' && !this.autoplay) this.input.requestLock();
  }

  /** Forget everything on the rock: used when a run starts and when returning to the title. */
  private clearRock(): void {
    this.stage.clearFx();
    this.swarm.clear();
    this.projectiles.clear();
    this.pickups.reset();
    this.turrets.clear();
    this.nukes.length = 0;
  }

  private resetAmmo(): void {
    for (const id of WEAPON_ORDER) this.ammo[id] = 0;
    this.ammo.rifle = Infinity;
  }

  private start(): void {
    this.startAudio();
    this.lock();
    this.clearRock();
    this.p.copy(START_P);
    this.f.copy(START_F);
    daylight.setPhase(MORNING, this.p);
    this.stage.pitch = 0.5;
    this.hp = this.maxHp;
    this.dead = false;
    this.deadFor = this.time = this.score = this.kills = this.sinceKill = 0;
    this.mult = 1;
    this.weapon = 'rifle';
    this.resetAmmo();
    for (const b of BUFF_IDS) this.buffs[b] = 0;
    this.fireCd = this.dashT = this.dashCd = this.invuln = this.recoil = 0;
    Object.assign(this.debug, { collected: 0, damageTaken: 0, updateMaxMs: 0 });
    this.stage.ranger.root.visible = this.stage.laser.visible = true;
    this.setState('playing');
    // Swallow the key press that started the run, so Space does not also dash.
    this.input.poll(0);
    this.beginWave(this.startWave);
  }

  private startAudio(): void {
    // `?autoplay` starts without a gesture, when browsers would only complain.
    if (this.autoplay) return;
    this.sfx.unlock();
    this.sfx.music(true);
  }

  private pause(): void {
    this.sfx.music(false);
    this.setState('paused');
  }

  private resume(): void {
    this.startAudio();
    this.lock();
    this.setState('playing');
    this.input.poll(0);
  }

  private toTitle(): void {
    this.sfx.music(false);
    this.clearRock();
    this.dead = false;
    this.buffs.shield = 0;
    this.p.copy(START_P);
    this.f.copy(START_F);
    this.stage.pitch = 0.1;
    this.stage.ranger.root.visible = true;
    this.stage.laser.visible = false;
    this.setState('title');
    this.input.poll(0);
  }

  private gameOver(): void {
    const score = Math.round(this.score);
    const newBest = score > this.best;
    if (newBest) {
      this.best = score;
      writeStore('phobos.best', String(score));
    }
    this.sfx.intensity = 0;
    this.hud.gameOver({ score, kills: this.kills, wave: this.wave, best: this.best, newBest, rank: rankFor(score), time: this.time });
    this.setState('gameover');
  }

  private setQuality(q: Quality, save = true): void {
    this.stage.setQuality(q);
    this.hud.setQualityLabel(`Quality: ${q === 'high' ? 'High' : 'Low'}`);
    if (save) writeStore('phobos.quality', q);
  }

  private toggleMute(): void {
    this.hud.setMuted(this.sfx.toggleMute());
  }

  // ---------------------------------------------------------------- main loop

  private frame(now: number): void {
    const dt = Math.min(1 / 20, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    let inp = this.input.poll(dt);
    if (inp.mute) this.toggleMute();

    const lostLock = this.wasLocked && !this.input.locked;
    this.wasLocked = this.input.locked;
    const settled = performance.now() - this.stateAt;

    switch (this.state) {
      case 'title':
        if (inp.confirm && settled > 200) this.start();
        break;
      case 'gameover':
        // Space is also dash: give a player who died mashing it time to notice.
        if (inp.confirm && settled > 1000) this.start();
        break;
      case 'paused':
        // Esc both releases the pointer and arrives as a key; do not let it resume at once.
        if ((inp.confirm || inp.pause) && settled > 250) this.resume();
        break;
      case 'playing': {
        if (inp.pause || (lostLock && !this.autoplay && !this.input.usingTouch)) {
          this.pause();
          break;
        }
        if (this.autoplay) inp = botFrame(this, dt, this.bot);
        const touch = this.input.usingTouch || this.input.isTouch;
        if (touch !== this.touchShown) this.hud.setTouch((this.touchShown = touch));
        this.measured(dt, inp);
        break;
      }
    }
    if (this.state === 'title') this.attract(dt);
    else if (this.state === 'gameover') this.simulate(dt);

    if (this.state === 'playing') this.updateHud(dt);
    if (this.state !== 'paused') this.draw(dt);
    this.stage.render();
  }

  private measured(dt: number, inp: InputFrame): void {
    const t0 = performance.now();
    this.step(dt, inp);
    const ms = performance.now() - t0;
    const d = this.debug;
    d.frames++;
    d.updateMs += (ms - d.updateMs) * 0.05;
    d.updateMaxMs = Math.max(d.updateMaxMs, ms);
  }

  /** One tick of play: the ranger first, then everything that reacts to the ranger. */
  private step(dt: number, inp: InputFrame): void {
    this.time += dt;
    if (this.dead) {
      this.stopFlame();
      this.deadFor += dt;
      if (this.deadFor > DEATH_DELAY) {
        this.gameOver();
        return;
      }
    } else {
      this.movePlayer(dt, inp);
      this.useWeapons(dt, inp);
      this.updateWave(dt);
    }
    this.sinceKill += dt;
    if (this.sinceKill > 3) this.mult = Math.max(1, this.mult - dt * 4);
    this.simulate(dt);
  }

  private simulate(dt: number): void {
    this.turrets.update(dt);
    this.projectiles.update(dt);
    this.swarm.update(dt);
    this.updateNukes(dt);
    this.processDeaths();
    this.pickups.update(dt);
    // A pickup collected above can kill too.
    this.processDeaths();
    this.swarm.compact();
    this.stage.updateFx(dt, this.p);
  }

  private attract(dt: number): void {
    rotateTangent(this.f, this.p, -0.05 * dt);
    advance(this.p, this.f, 2.6 * dt);
    // No collisions here, so steer round boulders by nudging the path sideways.
    pushOut(this.stage.boulders, this.p, 1.2);
    toTangent(this.f, this.p);
    this.animateRanger(dt, 2.6, 0);
    this.stage.updateFx(dt, this.p);
  }

  private draw(dt: number): void {
    this.stage.orient(this.p, this.f, dt);
    this.swarm.render();
    this.projectiles.render();
    const m = this.stage.ranger;
    m.shield.visible = this.buffs.shield > 0 && (this.buffs.shield > 2 || Math.floor(this.buffs.shield * 8) % 2 === 0);
    m.shield.rotation.y += dt * 0.9;
  }

  // ---------------------------------------------------------------- ranger

  private movePlayer(dt: number, inp: InputFrame): void {
    const { p, f, stage } = this;
    for (const b of BUFF_IDS) this.buffs[b] = Math.max(0, this.buffs[b] - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    this.dashCd = Math.max(0, this.dashCd - dt);
    stage.pitch = THREE.MathUtils.clamp(stage.pitch + inp.pitch, 0, 1);
    if (inp.turn) rotateTangent(f, p, -inp.turn);

    _r.crossVectors(f, p);
    const len = Math.min(1, Math.hypot(inp.mx, inp.my));
    _d.copy(f).multiplyScalar(inp.my).addScaledVector(_r, inp.mx);
    if (len > 0.01) toTangent(_d, p);
    else _d.copy(f);

    if (inp.dash && this.dashCd <= 0) {
      this.dashT = PLAYER.dashTime;
      this.dashCd = PLAYER.dashCooldown;
      this.invuln = Math.max(this.invuln, PLAYER.dashTime + 0.1);
      this.dashDir.copy(_d);
      this.sfx.dash();
    }
    let speed = PLAYER.speed * len * (this.buffs.speed > 0 ? 1.35 : 1);
    if (this.dashT > 0) {
      this.dashT -= dt;
      speed = PLAYER.speed * PLAYER.dashSpeed;
      _d.copy(this.dashDir);
      toTangent(_d, p);
      _v.copy(p).multiplyScalar(surfaceRadius(p) + 0.3 + Math.random() * 1.2);
      _w.copy(_d).multiplyScalar(-3);
      stage.particles.spawn(_v, _w, 0.5, 1.5, 2.6, 0.3, 0.22, 0, 2, -0.6, P.Glow, 0.5);
      _v.copy(p).multiplyScalar(surfaceRadius(p) + 0.15);
      stage.particles.spawn(_v, _w, 0.4, 0.37, 0.35, 0.55, 0.7, 0, 2, 1.8, P.Dust, 0.5);
    }
    if (speed > 0) {
      advance(p, _d, speed * dt, f);
      this.dashDir.copy(_d);
    }
    pushOut(stage.boulders, p, PLAYER.radius);
    toTangent(f, p);
    this.animateRanger(dt, speed * (inp.my < -0.3 ? -1 : 1), inp.mx * len);
  }

  /** A heavy alien will not be moved, so the ranger is. */
  shovePlayer(from: THREE.Vector3, dist: number): void {
    tangentToward(this.p, from, _d);
    advance(this.p, _d, -Math.min(dist, 0.5), this.f);
    pushOut(this.stage.boulders, this.p, PLAYER.radius);
    toTangent(this.f, this.p);
  }

  private animateRanger(dt: number, speed: number, strafe: number): void {
    const m = this.stage.ranger;
    this.stride += speed * dt * 1.9;
    const amp = Math.min(1, Math.abs(speed) / PLAYER.speed);
    const swing = Math.sin(this.stride) * 0.75 * amp;
    m.legL.rotation.x = swing;
    m.legR.rotation.x = -swing;
    m.torso.position.y = 0.78 + Math.abs(Math.cos(this.stride)) * 0.06 * amp;
    this.lean += (strafe - this.lean) * Math.min(1, dt * 10);
    m.torso.rotation.set(-0.1 * amp * Math.sign(speed || 1), -swing * 0.12, -this.lean * 0.16);
    m.root.rotation.z = -this.lean * 0.07;
    this.recoil = Math.max(0, this.recoil - dt * 8);
    m.gunArm.position.z = this.recoil * 0.16;
    m.gunArm.rotation.x = this.recoil * 0.07;
    poseRanger(m, this.stride, amp, this.lean);
    const heat = this.stage.muzzleHeat;
    (m.muzzle.material as THREE.MeshBasicMaterial).opacity = heat;
    m.muzzle.scale.setScalar(0.6 + heat * 0.7);
  }

  hurtPlayer(amount: number): void {
    if (this.dead || this.state !== 'playing' || this.invuln > 0 || this.buffs.shield > 0) return;
    this.debug.damageTaken += amount;
    this.hud.hurt(Math.min(1, amount / 35));
    this.sfx.hurt();
    this.stage.shake(0.2 + amount / 60);
    if (this.god) return;
    this.hp -= amount;
    if (this.hp <= 0) this.die();
  }

  private die(): void {
    const s = this.stage;
    this.hp = 0;
    this.dead = true;
    this.deadFor = 0;
    s.ranger.root.visible = s.laser.visible = false;
    s.particles.explosion(this.p, 3, s.fx, false);
    s.particles.blood(this.p, 1, Math.ceil(70 * s.fx), 0x991108, 8, 0.45);
    s.gibs.spawn(this.p, 1, 14, 0xc8ccd4, 8, 1.4);
    s.gibs.spawn(this.p, 1, 12, 0x991108, 7, 1.2);
    s.decals.add(this.p, 2.4, 0x991108, 0.8);
    s.flashes.flash(this.p, 1.5, 0xff6030, 260);
    s.rings.spawn(this.p, 7, 15, 0xff5530);
    s.shake(1);
    this.sfx.death();
    this.sfx.explosion(2);
  }

  // ---------------------------------------------------------------- weapons

  private useWeapons(dt: number, inp: InputFrame): void {
    if (inp.slot >= 0 && this.ammo[WEAPON_ORDER[inp.slot]] > 0) this.weapon = WEAPON_ORDER[inp.slot];
    if (inp.cycle) {
      const n = WEAPON_ORDER.length;
      let i = WEAPON_ORDER.indexOf(this.weapon);
      do i = (i + inp.cycle + n) % n;
      while (this.ammo[WEAPON_ORDER[i]] <= 0);
      this.weapon = WEAPON_ORDER[i];
    }
    this.fireCd -= dt;
    const flame = inp.fire && this.weapon === 'flamer';
    if (flame) this.spray(dt);
    else {
      this.stopFlame();
      if (inp.fire) {
        while (this.fireCd <= 0) {
          const w = WEAPONS[this.weapon];
          this.fireCd += 1 / (w.rate * (this.buffs.overdrive > 0 ? 1.8 : 1));
          this.projectiles.fire(w.id, this.buffs.explosive > 0);
          this.stage.muzzleFlash(w.color);
          this.sfx.shoot(w.id);
          this.recoil = Math.min(1.6, this.recoil + (w.rate < 3 ? 1.5 : 0.5));
          if (w.rate < 3) this.stage.shake(0.12);
          this.spend(1);
          if (this.weapon !== w.id) break;
        }
      }
    }
    this.fireCd = Math.max(this.fireCd, 0);
  }

  private spend(n: number): void {
    this.ammo[this.weapon] -= n;
    if (this.ammo[this.weapon] <= 0) {
      this.ammo[this.weapon] = 0;
      this.weapon = 'rifle';
      this.hud.toast('Out of ammo', '#aab');
    }
  }

  private stopFlame(): void {
    if (!this.flaming) return;
    this.flaming = false;
    this.sfx.flame(false);
  }

  private spray(dt: number): void {
    const { p, f, stage } = this;
    if (!this.flaming) this.sfx.flame(true);
    this.flaming = true;
    stage.muzzleFlash(WEAPONS.flamer.color);
    const boost = this.buffs.overdrive > 0 ? 1.8 : 1;
    _r.crossVectors(f, p);
    // Tilt the jet with the ground ahead, so it neither digs into a slope nor sails off a crest.
    _v.copy(p).addScaledVector(f, 4 / R);
    const climb = ((surfaceHeight(_v) - surfaceHeight(p)) / 4) * WEAPONS.flamer.speed;
    this.flameDebt += dt * 130 * stage.fx;
    for (; this.flameDebt >= 1; this.flameDebt--) {
      const w = WEAPONS.flamer;
      _d.copy(f);
      rotateTangent(_d, p, (Math.random() - 0.5) * 2 * w.spread);
      // Aimed slightly down so the jet follows the curve of the rock instead of leaving it.
      _w.copy(_d).multiplyScalar(w.speed * (0.75 + Math.random() * 0.4)).addScaledVector(p, climb - 2.8 + Math.random() * 1.8);
      _v.copy(p).multiplyScalar(surfaceRadius(p) + 1.05).addScaledVector(f, 1.2 + Math.random() * 0.3).addScaledVector(_r, 0.3);
      stage.particles.jet(_v, _w, w.life);
    }
    if (Math.random() < dt * 2.5) {
      // Scorch the ground where the jet licks it.
      _v.copy(p);
      advance(_v, rotateTangent(_d.copy(f), p, (Math.random() - 0.5) * 0.5), 3 + Math.random() * 3);
      stage.decals.add(_v, 0.8 + Math.random() * 0.5, 0, 1, 'soot');
    }
    for (const a of this.swarm.list) {
      if (a.dead) continue;
      const dist = chordDist(a.n, p) - a.def.radius;
      if (dist > FLAME_RANGE) continue;
      if (dist > 1.5 && tangentToward(p, a.n, _d).dot(f) < FLAME_ARC) continue;
      this.swarm.damage(a, WEAPONS.flamer.damage * boost * dt);
      a.flash = 0;
      a.burn = 3;
    }
    this.spend(Math.min(this.ammo.flamer, FLAME_AMMO * dt));
  }

  /**
   * Area damage with falloff. `playerDamage` is dealt to the ranger at the
   * centre (0 = harmless). `small` is for explosive rounds, which come at 20+
   * per second and must stay cheap to draw.
   */
  explode(n: THREE.Vector3, radius: number, damage: number, playerDamage: number, color: number, small = false): void {
    const s = this.stage;
    for (const a of this.swarm.list) {
      if (a.dead) continue;
      const d = Math.max(0, chordDist(a.n, n) - a.def.radius);
      if (d > radius) continue;
      tangentToward(a.n, n, _d).negate();
      this.swarm.damage(a, damage * (1 - 0.7 * (d / radius)), _d, small ? 1.5 : 6);
    }
    const pd = chordDist(this.p, n);
    if (playerDamage > 0 && pd < radius + PLAYER.radius) this.hurtPlayer(playerDamage * (1 - 0.5 * Math.min(1, pd / radius)));

    s.particles.explosion(n, radius, s.fx, small);
    if (!small || Math.random() < 0.25) s.decals.add(n, radius * 0.6, 0, 1, 'soot');
    s.flashes.flash(n, 1.4, color, small ? 40 : 200);
    if (!small) {
      s.rings.spawn(n, radius * 1.15, radius * 3.4, color);
      s.shake(Math.max(0, 0.5 - pd * 0.03));
    }
    this.sfx.explosion(small ? 0.2 : radius / 4);
  }

  // ---------------------------------------------------------------- deaths and scoring

  private processDeaths(): void {
    const q = this.swarm.deaths;
    if (!q.length) return;
    // With dozens dying at once (shockwave, chain reactions) each one gets a smaller splash.
    const crowd = Math.min(1, 14 / q.length);
    // An explosion in here may append to the queue; the loop picks those up as well.
    for (let i = 0; i < q.length; i++) this.onDeath(q[i], crowd);
    q.length = 0;
  }

  private onDeath(a: Alien, crowd: number): void {
    const { stage: s } = this;
    const { def, n } = a;
    const size = def.radius;
    const big = a.kind === 'brute' || a.kind === 'boss';
    const fx = s.fx * crowd;
    // Everything is flung the way the last hit was going.
    const dir = a.kb.lengthSq() > 0.5 ? _w.copy(a.kb).normalize() : undefined;
    s.particles.blood(n, size, Math.ceil((10 + size * 20) * fx), def.blood, 3.5 + size * 2.5, 0.3 + size * 0.2, dir);
    s.gibs.spawn(n, size * 0.8, Math.max(2, Math.ceil((2 + size * 6) * fx)), def.blood, 4 + size * 1.5, 0.7 + size * 0.55, dir);
    const splats = big ? 3 : 1 + Math.floor(Math.random() * 2);
    for (let k = 0; k < splats; k++) {
      _v.copy(n);
      // A pool under the body, then spatter thrown outward from it.
      if (k) advance(_v, rotateTangent(dir ? _d.copy(dir) : anyTangent(_v, _d), _v, (Math.random() - 0.5) * (dir ? 1 : 6.3)), size * (0.8 + Math.random()));
      s.decals.add(_v, size * (1.2 + Math.random() * 0.7) * (k ? 0.85 : 1), def.blood, 0.7 + Math.random() * 0.3, k ? 'spatter' : 'pool', k ? _d : dir);
    }
    this.sfx.squish(big);
    if (a.kind === 'boss') {
      s.flashes.flash(n, 3, 0xffe080, 400);
      s.rings.spawn(n, 9, 14, 0xffee66, 2);
      s.shake(0.8);
      this.sfx.explosion(2.5);
    }
    if (a.kind === 'bloater') this.explode(n, 3.2, 60, 25, 0xffa020);
    if (a.suicide || this.dead || this.state !== 'playing') return;

    this.kills++;
    this.score += def.score * this.mult;
    this.mult = Math.min(8, this.mult + 0.1);
    this.sinceKill = 0;
    if (a.kind === 'boss') {
      for (let k = 0; k < 3; k++) {
        _v.copy(n);
        advance(_v, rotateTangent(anyTangent(_v, _d), _v, (k * Math.PI * 2) / 3), 1.6);
        this.pickups.drop(_v);
      }
    } else if (Math.random() < def.drop) this.pickups.drop(n);
  }

  // ---------------------------------------------------------------- pickups

  collect(kind: PickupKind): void {
    this.debug.collected++;
    this.sfx.pickup();
    const s = this.stage;
    s.particles.burst(this.p, 0.8, Math.ceil(20 * s.fx), Pickups.color(kind).getHex(), 4, 0.13, 0.6, 2, 0.6, P.Ember);
    if (isWeapon(kind)) {
      const w = WEAPONS[kind];
      this.ammo[kind] += w.ammo;
      this.weapon = kind;
      this.fireCd = 0;
      this.hud.toast(`${w.name} +${w.ammo}`, w.css);
      return;
    }
    this.hud.toast(POWERUPS[kind].toast, css(POWERUPS[kind].color));
    this.applyPower(kind);
  }

  private applyPower(kind: PowerId): void {
    switch (kind) {
      case 'medkit':
        this.hp = Math.min(this.maxHp, this.hp + 40);
        break;
      case 'turret':
        this.turrets.deploy(this.p, this.f);
        break;
      case 'nuke':
        this.shockwave();
        break;
      default:
        this.buffs[kind] = DURATION[kind];
    }
  }

  private shockwave(): void {
    const s = this.stage;
    const reach = Math.PI * R;
    this.nukes.push({ id: ++this.nukeSeq, n: this.p.clone(), angle: 0 });
    s.rings.spawn(this.p, reach, reach / NUKE_TIME, 0xbfe4ff, 1.3);
    s.rings.spawn(this.p, reach, (reach / NUKE_TIME) * 0.93, 0x5090ff, 1);
    s.flashes.flash(this.p, 3, 0xffffff, 320);
    s.particles.burst(this.p, 1, Math.ceil(80 * s.fx), 0x90c8ff, 14, 0.14, 0.8, 0, 0.2, P.Spark);
    s.shake(1);
    this.sfx.nuke();
  }

  private updateNukes(dt: number): void {
    for (let i = this.nukes.length - 1; i >= 0; i--) {
      const k = this.nukes[i];
      k.angle += (Math.PI / NUKE_TIME) * dt;
      const c = k.angle >= Math.PI ? -2 : Math.cos(k.angle);
      for (const a of this.swarm.list) {
        // `nukeId` marks aliens the front has passed, including those spawned behind it.
        if (a.dead || a.nukeId >= k.id || a.n.dot(k.n) < c) continue;
        a.nukeId = k.id;
        if (a.kind === 'boss') this.swarm.damage(a, 400);
        else this.swarm.kill(a);
      }
      if (c === -2) this.nukes.splice(i, 1);
    }
  }

  // ---------------------------------------------------------------- waves

  private beginWave(w: number): void {
    this.wave = w;
    this.toSpawn = 10 + 6 * w;
    this.bossesToSpawn = w % 5 === 0 ? Math.min(3, w / 5) : 0;
    this.spawnCd = this.time === 0 ? 1.2 : 0.8;
    this.breather = 0;
    const fresh = ALIEN_KINDS.find((k) => ALIENS[k].minWave === w && w > 1);
    this.hud.banner(`WAVE ${w}`, this.bossesToSpawn ? 'MATRIARCH INBOUND' : fresh ? `New threat: ${ALIENS[fresh].name}` : w === 1 ? 'They know you are here' : '');
    this.sfx.wave();
  }

  private updateWave(dt: number): void {
    const alive = this.swarm.list.length;
    if (!this.toSpawn && !this.bossesToSpawn) {
      if (alive) return;
      if (this.breather <= 0) {
        this.breather = BREATHER;
        const bonus = 50 * this.wave;
        this.score += bonus;
        this.hud.toast(`Wave cleared +${bonus}`, '#8fd');
        return;
      }
      this.breather -= dt;
      if (this.breather <= 0) this.beginWave(this.wave + 1);
      return;
    }
    this.spawnCd -= dt;
    const cap = Math.min(this.stage.quality === 'high' ? 150 : 70, 20 + 8 * this.wave);
    if (this.spawnCd > 0 || alive >= cap) return;
    this.spawnCd = Math.max(0.12, 0.9 - 0.05 * this.wave);
    const boss = this.bossesToSpawn > 0;
    const kind = boss ? 'boss' : this.chooseKind();
    randomAround(this.stage.boulders, this.p, 1.15, Math.PI, ALIENS[kind].radius, _v);
    if (!this.swarm.spawn(kind, _v, this.wave)) return;
    if (boss) this.bossesToSpawn--;
    else this.toSpawn--;
    // Anything emerging behind a passing shockwave front is safe from it.
    const born = this.swarm.list[this.swarm.list.length - 1];
    for (const k of this.nukes) if (born.n.dot(k.n) > Math.cos(k.angle)) born.nukeId = k.id;
  }

  private chooseKind(): AlienKind {
    let total = 0;
    for (const k of ALIEN_KINDS) if (ALIENS[k].minWave <= this.wave) total += ALIENS[k].weight;
    let roll = Math.random() * total;
    for (const k of ALIEN_KINDS) {
      if (ALIENS[k].minWave > this.wave) continue;
      roll -= ALIENS[k].weight;
      if (roll < 0) return k;
    }
    return 'crawler';
  }

  // ---------------------------------------------------------------- HUD

  private updateHud(dt: number): void {
    const h = this.hudState;
    h.hp = this.hp;
    h.score = this.score;
    h.mult = this.mult;
    h.kills = this.kills;
    h.wave = this.wave;
    h.best = this.best;
    h.weapon = this.weapon;
    h.dash = 1 - this.dashCd / PLAYER.dashCooldown;
    h.buffs.length = 0;
    for (const id of BUFF_IDS) {
      if (this.buffs[id] <= 0) continue;
      this.buffViews[id].t = this.buffs[id];
      h.buffs.push(this.buffViews[id]);
    }
    let hp = 0;
    let max = 0;
    for (const a of this.swarm.list) {
      if (a.kind !== 'boss') continue;
      hp += Math.max(0, a.hp);
      max += a.maxHp;
    }
    h.boss = max ? hp / max : null;
    h.alive = this.swarm.list.length;
    this.hud.update(h);
    this.sfx.intensity = Math.min(1, this.wave * 0.06 + h.alive / 60);

    this.radarCd -= dt;
    if (this.radarCd <= 0) {
      this.radarCd = 0.05;
      this.drawRadar();
    }
  }

  private drawRadar(): void {
    _r.crossVectors(this.f, this.p);
    let i = 0;
    const put = (t: THREE.Vector3, c: string, s: number) => {
      const b = (this.blips[i++] ??= { a: 0, d: 0, c, s });
      b.a = Math.atan2(t.dot(_r), t.dot(this.f));
      b.d = Math.acos(THREE.MathUtils.clamp(t.dot(this.p), -1, 1)) / Math.PI;
      b.c = c;
      b.s = s;
    };
    for (const a of this.swarm.list) put(a.n, RADAR[a.kind][0], RADAR[a.kind][1]);
    for (const t of this.turrets.list) put(t.n, '#8cf', 3);
    for (const k of this.pickups.list) put(k.n, isWeapon(k.kind) ? '#ffe14d' : '#fff', 3.4);
    this.blips.length = i;
    this.hud.radar(this.blips);
  }

  // ---------------------------------------------------------------- test hooks

  /** Give the ranger a pickup as if it had just been collected. */
  debugGive(kind: PickupKind): void {
    this.collect(kind);
  }

  /** Spawn aliens in a ring `dist` metres away from the ranger. */
  debugSpawn(kind: AlienKind, count = 1, dist = 7): void {
    for (let i = 0; i < count; i++) {
      _v.copy(this.p);
      _d.copy(this.f);
      rotateTangent(_d, _v, count === 1 ? 0 : (i / count) * Math.PI * 2);
      advance(_v, _d, dist);
      if (!insideBoulder(this.stage.boulders, _v, 0.5)) this.swarm.spawn(kind, _v, this.wave);
    }
  }

  /** Direction of the sun in the rock's frame. */
  get sunDir(): THREE.Vector3 {
    return daylight.sun.clone();
  }

  /** Set the time of day: at the start point 0 is noon, 0.25 dusk, 0.5 midnight and 0.75 dawn. */
  debugSetDayPhase(phase: number): void {
    daylight.setPhase(phase, this.p);
  }

  /** Run `seconds` of play at 60 ticks/s without rendering, driven by the bot or a fixed input. */
  debugRun(seconds: number, input?: Partial<InputFrame>): void {
    const dt = 1 / 60;
    for (let t = 0; t < seconds && this.state === 'playing'; t += dt) {
      this.measured(dt, input ? Object.assign(emptyFrame(), input) : botFrame(this, dt, this.bot));
    }
    if (this.state === 'playing') this.updateHud(1);
  }
}
