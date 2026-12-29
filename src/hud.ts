import { WEAPONS, WEAPON_ORDER, type WeaponId } from './config';
import type { Buff, GameOverStats, HudApi, HudCallbacks, HudState, RadarBlip, Screen } from './hudapi';

const BEST_KEY = 'lastrock.best';
const noop = () => {};

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`HUD: missing #${id}`);
  return e as T;
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const fmtTime = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function storedBest(): number {
  try {
    return Number(localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    return 0;
  }
}

interface BuffView {
  root: HTMLElement;
  fill: HTMLElement;
  label: string;
  color: string;
  pct: number;
  seen: number;
}

/** DOM overlay: menus and in-game HUD. */
export class Hud implements HudApi {
  callbacks: HudCallbacks = { onStart: noop, onResume: noop, onQuit: noop, onToggleQuality: noop, onToggleMute: noop };

  private screen: Screen = 'title';
  private touchOn = false;
  private best = storedBest();

  private hudRoot = el('hud');
  private touch = el('touch');
  private screens = { title: el('title'), paused: el('paused'), gameover: el('gameover') };

  private score = el('score');
  private mult = el('mult');
  private wave = el('wave');
  private kills = el('kills');
  private alive = el('alive');
  private bestEl = el('best');
  private boss = el('boss');
  private bossFill = el('boss-fill');
  private health = el('health');
  private hp = el('hp');
  private hpFill = el('hp-fill');
  private dash = el('dash');
  private dashFill = el('dash-fill');
  private lowhp = el('lowhp');
  private hurtEl = el('hurt');
  private weaponBox = el('weapon');
  private weaponName = el('weapon-name');
  private ammo = el('ammo');
  private buffBox = el('buffs');
  private toasts = el('toasts');
  private bannerEl = el('banner');
  private bannerText = el('banner-text');
  private bannerSub = el('banner-sub');
  private radarCanvas = el<HTMLCanvasElement>('radar');
  private slots: HTMLElement[] = [];

  /** last rendered values, so that update() only touches the DOM on change */
  private last: Record<string, string | number | boolean | null> = {};
  private slotState: number[] = [];
  private buffs = new Map<string, BuffView>();
  private frame = 0;
  private bannerTimer = 0;
  private hurtAnim: Animation | null = null;

  constructor() {
    const slotBox = el('slots');
    WEAPON_ORDER.forEach((id, i) => {
      const s = document.createElement('div');
      s.className = 'slot';
      s.textContent = String(i + 1);
      s.title = WEAPONS[id].name;
      s.style.setProperty('--c', WEAPONS[id].css);
      slotBox.append(s);
      this.slots.push(s);
    });

    const tpl = el<HTMLTemplateElement>('controls-tpl');
    document.querySelectorAll('.controls-slot').forEach((slot) => slot.append(tpl.content.cloneNode(true)));

    this.bind('#start, #restart, #again', () => this.callbacks.onStart());
    this.bind('#resume', () => this.callbacks.onResume());
    this.bind('#quit, #to-title', () => this.callbacks.onQuit());
    this.bind('.q-btn', () => this.callbacks.onToggleQuality());
    this.bind('.m-btn', () => this.callbacks.onToggleMute());

    document.body.classList.toggle('is-touch', matchMedia('(pointer: coarse)').matches);
    this.showScreen('title');
  }

  private bind(selector: string, fn: () => void): void {
    document.querySelectorAll<HTMLButtonElement>(selector).forEach((b) => {
      b.addEventListener('click', (e) => {
        // after a mouse/touch click, don't leave focus behind to swallow Enter/Space
        if (e.detail > 0) b.blur();
        fn();
      });
      // a focused button handles Enter/Space itself; keep them from the game's global input
      b.addEventListener('keydown', (e) => {
        if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') e.stopPropagation();
      });
    });
  }

  showScreen(screen: Screen): void {
    this.screen = screen;
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.screens.title.hidden = screen !== 'title';
    this.screens.paused.hidden = screen !== 'paused';
    this.screens.gameover.hidden = screen !== 'gameover';
    this.hudRoot.hidden = screen !== 'playing' && screen !== 'paused';
    this.hudRoot.classList.toggle('dimmed', screen === 'paused');
    this.syncTouch();
    if (screen === 'title' || screen === 'gameover') this.clearTransient();
    if (screen === 'title') this.showTitleBest();
  }

  private showTitleBest(): void {
    this.best = Math.max(this.best, storedBest());
    const p = el('title-best');
    p.hidden = this.best <= 0;
    p.textContent = `BEST SCORE ${fmt(this.best)}`;
  }

  private clearTransient(): void {
    this.toasts.replaceChildren();
    clearTimeout(this.bannerTimer);
    this.bannerEl.classList.remove('on');
    this.hurtAnim?.cancel();
    this.lowhp.classList.remove('on');
    delete this.last.low;
  }

  private changed(key: string, value: string | number | boolean | null): boolean {
    if (this.last[key] === value) return false;
    this.last[key] = value;
    return true;
  }

  update(s: HudState): void {
    const score = Math.round(s.score);
    if (this.changed('score', score)) this.score.textContent = fmt(score);
    const mult = Math.round(s.mult * 10) / 10;
    if (this.changed('mult', mult)) {
      this.mult.textContent = `x${mult.toFixed(1)}`;
      this.mult.classList.toggle('hot', mult > 1);
    }
    if (this.changed('wave', s.wave)) this.wave.textContent = String(s.wave);
    if (this.changed('kills', s.kills)) this.kills.textContent = String(s.kills);
    if (this.changed('alive', s.alive)) this.alive.textContent = String(s.alive);
    const best = Math.round(Math.max(s.best, score));
    if (this.changed('best', best)) {
      this.best = Math.max(this.best, best);
      this.bestEl.textContent = fmt(best);
    }

    const boss = s.boss === null ? null : Math.ceil(Math.min(1, Math.max(0, s.boss)) * 100);
    if (this.changed('boss', boss)) {
      this.boss.hidden = boss === null;
      if (boss !== null) this.bossFill.style.width = `${boss}%`;
    }

    const hp = Math.max(0, Math.ceil(s.hp));
    if (this.changed('hp', hp)) this.hp.textContent = String(hp);
    const frac = s.maxHp > 0 ? Math.min(1, Math.max(0, s.hp / s.maxHp)) : 0;
    const hpPct = Math.round(frac * 100);
    if (this.changed('hpPct', hpPct)) this.hpFill.style.width = `${hpPct}%`;
    const low = frac < 0.3;
    if (this.changed('low', low)) {
      this.health.classList.toggle('low', low);
      this.lowhp.classList.toggle('on', low);
    }

    const dash = Math.floor(Math.min(1, Math.max(0, s.dash)) * 100);
    if (this.changed('dash', dash)) {
      this.dashFill.style.width = `${dash}%`;
      this.dash.classList.toggle('ready', dash >= 100);
    }

    this.updateWeapons(s.weapon, s.ammo);
    this.updateBuffs(s.buffs);
  }

  private updateWeapons(weapon: WeaponId, ammo: Record<WeaponId, number>): void {
    if (this.changed('weapon', weapon)) {
      this.weaponName.textContent = WEAPONS[weapon].name;
      this.weaponBox.style.setProperty('--c', WEAPONS[weapon].css);
    }
    const n = Math.ceil(ammo[weapon]);
    if (this.changed('ammo', n)) this.ammo.textContent = n === Infinity ? '∞' : String(n);
    for (let i = 0; i < WEAPON_ORDER.length; i++) {
      const id = WEAPON_ORDER[i];
      const state = (ammo[id] > 0 ? 1 : 0) + (id === weapon ? 2 : 0);
      if (this.slotState[i] === state) continue;
      this.slotState[i] = state;
      this.slots[i].classList.toggle('carried', (state & 1) !== 0);
      this.slots[i].classList.toggle('selected', (state & 2) !== 0);
    }
  }

  private updateBuffs(buffs: Buff[]): void {
    const frame = ++this.frame;
    for (const b of buffs) {
      let v = this.buffs.get(b.id);
      if (!v) {
        const root = document.createElement('div');
        root.className = 'buff';
        root.append(document.createElement('span'), document.createElement('i'));
        this.buffBox.append(root);
        v = { root, fill: root.lastChild as HTMLElement, label: '', color: '', pct: -1, seen: 0 };
        this.buffs.set(b.id, v);
      }
      v.seen = frame;
      if (v.label !== b.label) v.root.firstChild!.textContent = v.label = b.label;
      if (v.color !== b.color) v.root.style.setProperty('--c', (v.color = b.color));
      const pct = b.max > 0 ? Math.round(Math.min(1, Math.max(0, b.t / b.max)) * 100) : 100;
      if (v.pct !== pct) v.fill.style.width = `${(v.pct = pct)}%`;
    }
    if (this.buffs.size === buffs.length) return;
    for (const [id, v] of this.buffs) {
      if (v.seen === frame) continue;
      v.root.remove();
      this.buffs.delete(id);
    }
  }

  toast(text: string, color?: string): void {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    if (color) t.style.setProperty('--c', color);
    this.toasts.append(t);
    while (this.toasts.childElementCount > 4) this.toasts.firstElementChild!.remove();
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 400);
    }, 2200);
  }

  banner(text: string, sub = ''): void {
    this.bannerText.textContent = text;
    this.bannerSub.textContent = sub;
    this.bannerEl.classList.add('on');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.bannerEl.classList.remove('on'), 2000);
  }

  hurt(amount: number): void {
    const peak = Math.min(1, 0.2 + Math.max(0, amount));
    this.hurtAnim?.cancel();
    this.hurtAnim = this.hurtEl.animate([{ opacity: peak }, { opacity: 0 }], { duration: 500, easing: 'ease-out' });
  }

  radar(blips: RadarBlip[]): void {
    const canvas = this.radarCanvas;
    const size = canvas.clientWidth;
    if (!size) return;
    const dpr = window.devicePixelRatio || 1;
    const px = Math.round(size * dpr);
    if (canvas.width !== px) canvas.width = canvas.height = px;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);

    const c = size / 2;
    const r = c - 7; // margin so that large blips on the rim aren't clipped
    const circle = (x: number, y: number, rad: number) => {
      g.beginPath();
      g.arc(x, y, rad, 0, Math.PI * 2);
    };
    circle(c, c, r);
    g.fillStyle = 'rgba(8, 11, 18, 0.62)';
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = 'rgba(85, 204, 255, 0.55)';
    g.stroke();
    circle(c, c, r * 0.5);
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(85, 204, 255, 0.22)';
    g.stroke();

    for (const b of blips) {
      const d = Math.min(1, Math.max(0, b.d)) * r;
      circle(c + Math.sin(b.a) * d, c - Math.cos(b.a) * d, b.s);
      g.fillStyle = b.c;
      g.fill();
    }

    // the ranger, facing up
    g.beginPath();
    g.moveTo(c, c - 6);
    g.lineTo(c + 4.5, c + 5);
    g.lineTo(c, c + 2);
    g.lineTo(c - 4.5, c + 5);
    g.closePath();
    g.fillStyle = '#fff';
    g.fill();
  }

  gameOver(stats: GameOverStats): void {
    this.best = Math.max(this.best, stats.best);
    el('go-score').textContent = fmt(stats.score);
    el('go-best').textContent = fmt(stats.best);
    el('go-kills').textContent = fmt(stats.kills);
    el('go-wave').textContent = String(stats.wave);
    el('go-time').textContent = fmtTime(stats.time);
    el('go-rank').textContent = stats.rank;
    el('newbest').hidden = !stats.newBest;
  }

  setTouch(on: boolean): void {
    this.touchOn = on;
    document.body.classList.toggle('is-touch', on);
    this.syncTouch();
  }

  private syncTouch(): void {
    this.touch.hidden = !(this.touchOn && this.screen === 'playing');
  }

  setQualityLabel(text: string): void {
    document.querySelectorAll('.q-btn').forEach((b) => (b.textContent = text));
  }

  setMuted(muted: boolean): void {
    document.querySelectorAll('.m-btn').forEach((b) => {
      b.textContent = muted ? 'Sound: Off' : 'Sound: On';
      b.setAttribute('aria-pressed', String(muted));
    });
  }
}
