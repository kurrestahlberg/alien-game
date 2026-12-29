import * as THREE from 'three';
import { DURATION, POWERUPS, R, WEAPONS, WEAPON_ORDER, type PickupKind, type PowerId, type WeaponId } from './config';
import type { Game } from './game';
import { beaconGeometry, beaconMaterial, nameplate, pickupGeometry, propMaterial } from './fx-props';
import { advance, anyTangent, chordDist, rotateTangent, surfaceRadius } from './sphere';
import { pushOut } from './world';

const MAX_LIVE = 8;
const REACH = 1.3;
const POWER_IDS = Object.keys(POWERUPS) as PowerId[];
const UP = new THREE.Vector3(0, 1, 0);

export const isWeapon = (k: PickupKind): k is WeaponId => k in WEAPONS;

export interface Pickup {
  kind: PickupKind;
  n: THREE.Vector3;
  life: number;
  root: THREE.Group;
  item: THREE.Object3D;
}

/** Shared geometry and materials for one kind; each pickup only creates cheap Object3Ds. */
interface Look {
  geo: THREE.BufferGeometry;
  beamMat: THREE.Material;
  label: THREE.Sprite;
}

export class Pickups {
  readonly list: Pickup[] = [];
  private looks = new Map<PickupKind, Look>();
  private mat = propMaterial();
  private beam = beaconGeometry();
  private clock: THREE.IUniform<number> = { value: 0 };
  private supply = 0;
  private suppliesSent = 0;
  private time = 0;

  constructor(private game: Game, private parent: THREE.Object3D) {
    // Prepare every kind up front so the first drop of each does not stall a frame.
    for (const k of [...POWER_IDS, ...WEAPON_ORDER]) this.look(k);
  }

  static color(kind: PickupKind): THREE.Color {
    return new THREE.Color(isWeapon(kind) ? WEAPONS[kind].css : POWERUPS[kind].color);
  }

  private look(kind: PickupKind): Look {
    let l = this.looks.get(kind);
    if (!l) {
      const color = Pickups.color(kind);
      const label = isWeapon(kind) ? kind.toUpperCase() : POWERUPS[kind].label;
      l = {
        geo: pickupGeometry(kind, color),
        beamMat: beaconMaterial(color, this.clock),
        label: nameplate(label, color.getHex()),
      };
      this.looks.set(kind, l);
    }
    return l;
  }

  reset(): void {
    for (const k of this.list) this.parent.remove(k.root);
    this.list.length = 0;
    this.supply = 5;
    this.suppliesSent = 0;
  }

  spawn(kind: PickupKind, at: THREE.Vector3): void {
    const look = this.look(kind);
    const n = at.clone();
    pushOut(this.game.stage.boulders, n, 0.8);
    const root = new THREE.Group();
    root.position.copy(n).multiplyScalar(surfaceRadius(n));
    root.quaternion.setFromUnitVectors(UP, n);
    const item = new THREE.Mesh(look.geo, this.mat);
    item.castShadow = item.receiveShadow = true;
    const beam = new THREE.Mesh(this.beam, look.beamMat);
    beam.frustumCulled = false;
    beam.renderOrder = 1;
    const label = look.label.clone();
    label.position.y = 2;
    root.add(item, beam, label);
    this.parent.add(root);
    this.list.push({ kind, n, life: DURATION.pickup, root, item });
  }

  /** Weighted choice: about half weapons, half power-ups. */
  choose(): PickupKind {
    const g = this.game;
    const crates = WEAPON_ORDER.filter((w) => w !== 'rifle' && WEAPONS[w].minWave <= g.wave);
    if (crates.length && Math.random() < 0.48) return crates[Math.floor(Math.random() * crates.length)];
    let total = 0;
    const weight = (k: PowerId) => {
      if (k !== 'medkit') return POWERUPS[k].weight;
      return g.hp >= g.maxHp ? 0 : POWERUPS.medkit.weight * (g.hp < g.maxHp * 0.4 ? 3 : 1);
    };
    for (const k of POWER_IDS) total += weight(k);
    let roll = Math.random() * total;
    for (const k of POWER_IDS) if ((roll -= weight(k)) < 0) return k;
    return 'shield';
  }

  /** Random drop; ignored when enough pickups are already lying around. */
  drop(at: THREE.Vector3): void {
    if (this.list.length < MAX_LIVE) this.spawn(this.choose(), at);
  }

  /** Guaranteed crate a short run away from the ranger. */
  private sendSupply(): void {
    const g = this.game;
    const n = g.p.clone();
    const d = rotateTangent(anyTangent(n, new THREE.Vector3()), n, Math.random() * Math.PI * 2);
    advance(n, d, R * (0.4 + Math.random() * 0.5));
    if (this.list.length >= MAX_LIVE) this.remove(0);
    // The very first crate is always a gun: it shows what crates are for.
    this.spawn(this.suppliesSent++ === 0 ? 'scatter' : this.choose(), n);
  }

  private remove(i: number): void {
    this.parent.remove(this.list[i].root);
    this.list.splice(i, 1);
  }

  update(dt: number): void {
    const g = this.game;
    this.time += dt;
    this.clock.value = this.time;
    if (!g.dead && g.state === 'playing') {
      this.supply -= dt;
      if (this.supply <= 0) {
        this.supply = 22;
        this.sendSupply();
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const k = this.list[i];
      k.life -= dt;
      const phase = this.time + k.n.x * 9;
      k.item.rotation.set(0.1 * Math.sin(phase * 1.3), phase * 0.9, 0.1 * Math.cos(phase * 1.1));
      k.item.position.y = 0.88 + 0.08 * Math.sin(phase * 1.9);
      k.root.visible = k.life > 4 || Math.floor(k.life * 7) % 2 === 0;
      if (k.life <= 0) this.remove(i);
      else if (!g.dead && chordDist(k.n, g.p) < REACH) {
        this.remove(i);
        g.collect(k.kind);
      }
    }
  }
}
