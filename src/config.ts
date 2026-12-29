/** Mean radius of the rock, in metres; terrain.ts adds hills and craters to it. A lap takes about 14 seconds. */
export const R = 16.5;

export const PLAYER = {
  speed: 7.2,
  maxHp: 100,
  radius: 0.5,
  dashSpeed: 2.7,
  dashTime: 0.22,
  dashCooldown: 1.6,
};

export type AlienKind = 'crawler' | 'skitter' | 'spitter' | 'bloater' | 'brute' | 'boss';

export interface AlienDef {
  kind: AlienKind;
  name: string;
  hp: number;
  speed: number;
  radius: number;
  scale: number;
  damage: number;
  score: number;
  blood: number;
  minWave: number;
  weight: number;
  cap: number;
  drop: number;
}

export const ALIENS: Record<AlienKind, AlienDef> = {
  crawler: { kind: 'crawler', name: 'Crawler', hp: 22, speed: 3.6, radius: 0.55, scale: 1, damage: 8, score: 10, blood: 0x2f9a18, minWave: 1, weight: 10, cap: 150, drop: 0.055 },
  skitter: { kind: 'skitter', name: 'Skitter', hp: 10, speed: 6.2, radius: 0.42, scale: 0.85, damage: 5, score: 15, blood: 0x8a28a8, minWave: 2, weight: 6, cap: 110, drop: 0.045 },
  spitter: { kind: 'spitter', name: 'Spitter', hp: 30, speed: 2.8, radius: 0.6, scale: 1.1, damage: 6, score: 25, blood: 0x149080, minWave: 3, weight: 3, cap: 40, drop: 0.1 },
  bloater: { kind: 'bloater', name: 'Bloater', hp: 40, speed: 2.6, radius: 0.8, scale: 1.3, damage: 0, score: 30, blood: 0xb06a0c, minWave: 4, weight: 2.5, cap: 40, drop: 0.1 },
  brute: { kind: 'brute', name: 'Brute', hp: 260, speed: 2.2, radius: 1.25, scale: 2.2, damage: 22, score: 120, blood: 0xa01818, minWave: 5, weight: 1, cap: 16, drop: 0.5 },
  boss: { kind: 'boss', name: 'Matriarch', hp: 1600, speed: 1.7, radius: 2.3, scale: 4, damage: 35, score: 1000, blood: 0xa8a818, minWave: 999, weight: 0, cap: 4, drop: 1 },
};
export const ALIEN_KINDS = Object.keys(ALIENS) as AlienKind[];

export type WeaponId = 'rifle' | 'scatter' | 'minigun' | 'flamer' | 'launcher' | 'lance';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  /** shots per second */
  rate: number;
  damage: number;
  pellets: number;
  spread: number;
  speed: number;
  life: number;
  /** ammo granted per crate; Infinity for the sidearm */
  ammo: number;
  color: [number, number, number];
  minWave: number;
  css: string;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: { id: 'rifle', name: 'Pulse Rifle', rate: 7, damage: 12, pellets: 1, spread: 0.015, speed: 42, life: 0.85, ammo: Infinity, color: [0.4, 1.6, 2.4], minWave: 0, css: '#5cf' },
  scatter: { id: 'scatter', name: 'Scatter Gun', rate: 1.7, damage: 10, pellets: 9, spread: 0.24, speed: 40, life: 0.42, ammo: 36, color: [2.4, 1.6, 0.4], minWave: 1, css: '#fc5' },
  minigun: { id: 'minigun', name: 'Minigun', rate: 22, damage: 9, pellets: 1, spread: 0.07, speed: 46, life: 0.8, ammo: 400, color: [2.4, 2.0, 0.8], minWave: 2, css: '#fe8' },
  flamer: { id: 'flamer', name: 'Flamethrower', rate: 30, damage: 75, pellets: 1, spread: 0.3, speed: 13, life: 0.55, ammo: 160, color: [2.4, 0.9, 0.2], minWave: 2, css: '#f83' },
  launcher: { id: 'launcher', name: 'Grenade Launcher', rate: 1.5, damage: 95, pellets: 1, spread: 0.02, speed: 15, life: 3, ammo: 14, color: [2.4, 0.7, 0.2], minWave: 3, css: '#f63' },
  lance: { id: 'lance', name: 'Orbital Lance', rate: 1.1, damage: 70, pellets: 1, spread: 0, speed: 58, life: (2 * Math.PI * R) / 58, ammo: 16, color: [2.2, 0.5, 2.6], minWave: 4, css: '#d6f' },
};
export const WEAPON_ORDER: WeaponId[] = ['rifle', 'scatter', 'minigun', 'flamer', 'launcher', 'lance'];

export type PowerId = 'medkit' | 'shield' | 'turret' | 'explosive' | 'overdrive' | 'speed' | 'nuke';
export type PickupKind = PowerId | WeaponId;

export interface PickupDef {
  label: string;
  color: number;
  weight: number;
  toast: string;
}

export const POWERUPS: Record<PowerId, PickupDef> = {
  medkit: { label: 'MEDKIT', color: 0xff4455, weight: 5, toast: 'Medkit: +40 health' },
  shield: { label: 'SHIELD', color: 0x44aaff, weight: 2.5, toast: 'Energy shield online' },
  turret: { label: 'SENTRY', color: 0xcccccc, weight: 3, toast: 'Sentry gun deployed' },
  explosive: { label: 'EXPLOSIVE', color: 0xff8822, weight: 3, toast: 'Explosive rounds' },
  overdrive: { label: 'OVERDRIVE', color: 0xffee33, weight: 3, toast: 'Overdrive: fire rate up' },
  speed: { label: 'BOOSTERS', color: 0x55ff88, weight: 2.5, toast: 'Boosters: speed up' },
  nuke: { label: 'SHOCKWAVE', color: 0xffffff, weight: 1, toast: 'SHOCKWAVE!' },
};

export const DURATION = { shield: 9, explosive: 14, overdrive: 12, speed: 12, turret: 26, pickup: 22 };

export const RANKS: [number, string][] = [
  [0, 'Recruit'],
  [500, 'Trooper'],
  [2000, 'Corporal'],
  [5000, 'Sergeant'],
  [10000, 'Lieutenant'],
  [20000, 'Captain'],
  [40000, 'Major'],
  [75000, 'Colonel'],
  [125000, 'Commander'],
  [200000, 'Legend of the Rock'],
];

export function rankFor(score: number): string {
  let r = RANKS[0][1];
  for (const [min, name] of RANKS) if (score >= min) r = name;
  return r;
}
