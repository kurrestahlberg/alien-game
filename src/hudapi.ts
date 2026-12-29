import type { WeaponId } from './config';

/** Contract between the game loop (game.ts) and the DOM overlay (hud.ts). */

export type Screen = 'title' | 'playing' | 'paused' | 'gameover';

export interface Buff {
  id: string;
  label: string;
  /** seconds remaining and full duration */
  t: number;
  max: number;
  /** CSS colour */
  color: string;
}

export interface HudState {
  hp: number;
  maxHp: number;
  score: number;
  /** kill-combo multiplier, 1..8 */
  mult: number;
  kills: number;
  wave: number;
  best: number;
  weapon: WeaponId;
  /** ammo per weapon; Infinity for the rifle, 0 = not carried */
  ammo: Record<WeaponId, number>;
  buffs: Buff[];
  /** 0..1, 1 = dash available */
  dash: number;
  /** boss health 0..1, or null when no boss is alive */
  boss: number | null;
  /** aliens currently alive */
  alive: number;
}

export interface RadarBlip {
  /** bearing in radians relative to the ranger's facing: 0 = dead ahead, positive = to the right */
  a: number;
  /** surface distance as a fraction of half the rock's circumference: 0 = at the ranger, 1 = antipode */
  d: number;
  /** CSS colour */
  c: string;
  /** dot radius in px */
  s: number;
}

export interface GameOverStats {
  score: number;
  kills: number;
  wave: number;
  best: number;
  newBest: boolean;
  rank: string;
  /** seconds survived */
  time: number;
}

export interface HudCallbacks {
  /** Start / restart a run. Always invoked from a user gesture (click, tap, key). */
  onStart: () => void;
  onResume: () => void;
  /** Return to the title screen from pause or game over. */
  onQuit: () => void;
  onToggleQuality: () => void;
  onToggleMute: () => void;
}

export interface HudApi {
  callbacks: HudCallbacks;
  showScreen(screen: Screen): void;
  /** Called every frame while playing; must be cheap (only touch the DOM when a value changed). */
  update(state: HudState): void;
  /** Small transient message, e.g. a pickup. */
  toast(text: string, color?: string): void;
  /** Large centre announcement, e.g. "WAVE 5" with an optional sub-line. */
  banner(text: string, sub?: string): void;
  /** Red damage flash; `amount` is roughly 0..1. */
  hurt(amount: number): void;
  /** Called ~20 times a second with every blip to draw. */
  radar(blips: RadarBlip[]): void;
  gameOver(stats: GameOverStats): void;
  /** Show or hide the on-screen touch controls. */
  setTouch(on: boolean): void;
  setQualityLabel(text: string): void;
  setMuted(muted: boolean): void;
}
