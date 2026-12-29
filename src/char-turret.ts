import * as THREE from 'three';
import { suitMaterial } from './char-materials';
import { blend, bone, carve, drum, engrave, slab, tint, type Field, type TubePoint } from './char-mesh';
import { coat, hardware, lamp } from './char-ranger';

export interface TurretModel {
  root: THREE.Group;
  head: THREE.Group;
}

const pt = (x: number, y: number, z: number, r: number): TubePoint => ({ p: [x, y, z], r });
const paint = coat(0x9a9f98, 0.45, 0.1), steel = coat(0x80858c, 0.36, 0.95), dark = coat(0x2a2d32, 0.45, 0.8), rubber = coat(0x17181b, 0.8, 0, 0.5);

let shared: { stand: THREE.BufferGeometry; head: THREE.BufferGeometry } | null = null;

function geometry(): { stand: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  if (shared) return shared;
  const stand = hardware();
  stand.reach = 0.06;
  // Slewing ring and column.
  stand.sculpt(blend(0.02, drum(0, 0.52, 0, 1, 0.075, 0.16, 0.012), drum(0, 0.42, 0, 1, 0.12, 0.045, 0.014)), 0.017, paint, 0.3, [0, 0.5, 0]);
  stand.sculpt(blend(0.006, drum(0, 0.675, 0, 1, 0.12, 0.018, 0.007), drum(0, 0.7, 0, 1, 0.095, 0.02, 0.006)), 0.0155, steel, 0.2, [0, 0.69, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const s = Math.sin(a), c = Math.cos(a);
    const at = (r: number, y: number, rad: number) => pt(s * r, y, c * r, rad);
    stand.sculpt(bone([s * 0.1, 0.42, c * 0.1], [s * 0.3, 0.27, c * 0.3], 0.042, 0.034), 0.016, paint, 0.3, [s * 0.2, 0.35, c * 0.2]);
    stand.tube([at(0.27, 0.29, 0.024), at(0.43, 0.06, 0.02)], 10, 1, steel, { straight: true });
    stand.tube([at(0.075, 0.33, 0.012), at(0.33, 0.215, 0.012)], 8, 1, steel, { straight: true });
    stand.sculpt(blend(0.012, drum(s * 0.445, 0.022, c * 0.445, 1, 0.062, 0.02, 0.009), drum(s * 0.438, 0.05, c * 0.438, 1, 0.034, 0.025, 0.009)), 0.0155, rubber, 0.12, [s * 0.445, 0.04, c * 0.445]);
  }

  const head = hardware();
  head.reach = 0.06;
  const box = blend(0.03, slab(0, 0.01, -0.02, 0.135, 0.105, 0.2, 0.045), slab(0, 0.0, 0.17, 0.1, 0.075, 0.09, 0.03));
  const seams: Field = (_x, y, z) => Math.min(Math.abs(z - 0.06), Math.abs(z + 0.13), Math.abs(y - 0.045)) - 0.0035;
  head.sculpt(engrave(box, seams), 0.0155, coat(0x9a9f98, 0.45, 0.1, 0, (p) => {
    // Hazard chevrons on the cheeks.
    if (Math.abs(p.x) > 0.11 && p.z > -0.11 && p.z < 0.04 && p.y < 0.03) tint(p, Math.sin((p.z + p.y) * 95) > 0 ? 0xd8780c : 0x1c1d1f);
  }), 0.36, [0, 0, 0.03]);
  // Ammunition drum, yoke bolts and cooling fins.
  head.sculpt(blend(0.01, drum(-0.185, -0.01, -0.04, 0, 0.1, 0.045, 0.014), drum(-0.225, -0.01, -0.04, 0, 0.05, 0.02, 0.008)), 0.0155, dark, 0.2, [-0.19, -0.01, -0.04]);
  head.sculpt(blend(0.008, drum(0.15, -0.01, -0.02, 0, 0.06, 0.028, 0.01), drum(0.18, -0.01, -0.02, 0, 0.03, 0.02, 0.006)), 0.0145, steel, 0.12, [0.155, -0.01, -0.02]);
  for (let i = 0; i < 5; i++) head.sculpt(slab(0, 0.0, -0.225 - i * 0.017, 0.085, 0.07, 0.0045, 0.003), 0.0125, dark, 0.14, [0, 0, -0.25]);
  for (const s of [-1, 1]) {
    const x = s * 0.055;
    head.tube([pt(x, 0, 0.22, 0.034), pt(x, 0, 0.4, 0.032), pt(x, 0, 0.402, 0.019), pt(x, 0, 0.68, 0.0175), pt(x, 0, 0.682, 0.028), pt(x, 0, 0.78, 0.029)], 14, 1, coat(0x3a3d42, 0.36, 0.9), { straight: true });
    head.orb([x, 0, 0.781], [0.015, 0.015, 0.002], 8, coat(0x020202, 0.9, 0));
    for (let i = 0; i < 4; i++) head.sculpt(carve(drum(x, 0, 0.27 + i * 0.034, 2, 0.041, 0.006, 0.003), drum(x, 0, 0.3, 2, 0.028, 0.2)), 0.012, steel, 0.07, [x, 0, 0.27 + i * 0.034]);
  }
  // Sensor mast: hooded lens and a warning lamp.
  head.sculpt(carve(blend(0.012, slab(0, 0.15, 0.05, 0.06, 0.038, 0.06, 0.018), drum(0, 0.11, 0.04, 1, 0.03, 0.03)), drum(0, 0.152, 0.12, 2, 0.026, 0.03), 0.006), 0.013, dark, 0.14, [0, 0.14, 0.05]);
  head.orb([0, 0.152, 0.094], [0.025, 0.025, 0.01], 12, lamp(0xff4a18, 3));
  head.orb([0, 0.2, -0.05], [0.024, 0.03, 0.024], 10, lamp(0xff4a18, 1.6));
  head.sculpt(drum(0, 0.125, -0.05, 1, 0.034, 0.045, 0.01), 0.0135, steel, 0.09, [0, 0.13, -0.05]);
  head.tube([pt(-0.09, 0.09, -0.15, 0.007), pt(-0.09, 0.34, -0.17, 0.0035)], 6, 1, dark, { straight: true });
  return (shared = { stand: stand.build(), head: head.build() });
}

/** Sentry gun. Head faces +Z. */
export function buildTurret(): TurretModel {
  const g = geometry();
  const mat = suitMaterial();
  const mesh = (geo: THREE.BufferGeometry) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = true;
    return o;
  };
  const root = new THREE.Group();
  root.add(mesh(g.stand));
  const head = new THREE.Group();
  head.position.y = 0.85;
  head.add(mesh(g.head));
  root.add(head);
  return { root, head };
}
