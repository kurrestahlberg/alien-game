import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AlienKind } from './config';

type V3 = [number, number, number];

const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _qq = new THREE.Quaternion();
const _c = new THREE.Color();

/** A primitive, transformed and painted with a flat vertex colour, ready for merging. */
function part(geo: THREE.BufferGeometry, color: number, pos: V3, scale: V3 | number = 1, rot: V3 = [0, 0, 0]): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.deleteAttribute('uv');
  const s = typeof scale === 'number' ? ([scale, scale, scale] as V3) : scale;
  _qq.setFromEuler(_e.set(rot[0], rot[1], rot[2]));
  _m.compose(new THREE.Vector3(...pos), _qq, new THREE.Vector3(...s));
  g.applyMatrix4(_m);
  g.computeVertexNormals();
  _c.set(color);
  const n = g.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const sphere = (r: number, d = 1) => new THREE.IcosahedronGeometry(r, d);
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
const cone = (r: number, h: number, seg = 5) => new THREE.ConeGeometry(r, h, seg);
const cyl = (r1: number, r2: number, h: number, seg = 6) => new THREE.CylinderGeometry(r1, r2, h, seg);
const HALF = Math.PI / 2;

export interface AlienGeo {
  body: THREE.BufferGeometry;
  legsA: THREE.BufferGeometry;
  legsB: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  height: number;
}

/** Side legs: boxes reaching out and down from the body. `side` = +1 right, -1 left. */
function leg(color: number, side: number, z: number, y: number, len: number, thick: number, droop = 0.55): THREE.BufferGeometry {
  const cx = side * (len * 0.5 * Math.cos(droop) + 0.18);
  return part(box(len, thick, thick), color, [cx, y, z], 1, [0, 0, -side * droop]);
}

/** All models face +Z, stand on y = 0 and are roughly one metre long before scaling. */
export function buildAlienGeometry(kind: AlienKind): AlienGeo {
  const body: THREE.BufferGeometry[] = [];
  const a: THREE.BufferGeometry[] = [];
  const b: THREE.BufferGeometry[] = [];
  const glow: THREE.BufferGeometry[] = [];
  let height = 0.9;

  switch (kind) {
    case 'crawler': {
      const shell = 0x56682c, dark = 0x2c3518, bone = 0xcfc79a;
      body.push(part(sphere(0.5, 1), shell, [0, 0.45, -0.05], [0.8, 0.55, 1.15]));
      body.push(part(sphere(0.3, 1), dark, [0, 0.4, 0.6], [1, 0.8, 1]));
      for (const s of [-1, 1]) body.push(part(cone(0.06, 0.36, 4), bone, [s * 0.14, 0.32, 0.92], 1, [HALF, 0, -s * 0.25]));
      for (let i = 0; i < 3; i++) body.push(part(cone(0.1, 0.32, 4), dark, [0, 0.76 - i * 0.04, 0.2 - i * 0.3], 1, [-0.4, 0, 0]));
      for (const s of [-1, 1]) glow.push(part(sphere(0.07, 0), 0xd8ff30, [s * 0.14, 0.5, 0.82]));
      a.push(leg(dark, 1, 0.35, 0.22, 0.6, 0.08), leg(dark, -1, 0, 0.22, 0.65, 0.08), leg(dark, 1, -0.38, 0.22, 0.6, 0.08));
      b.push(leg(dark, -1, 0.35, 0.22, 0.6, 0.08), leg(dark, 1, 0, 0.22, 0.65, 0.08), leg(dark, -1, -0.38, 0.22, 0.6, 0.08));
      height = 0.8;
      break;
    }
    case 'skitter': {
      const skin = 0x6a3080, dark = 0x2e1438;
      body.push(part(sphere(0.5, 1), skin, [0, 0.5, 0], [0.42, 0.34, 1.05]));
      body.push(part(cone(0.16, 0.5, 5), dark, [0, 0.48, 0.68], 1, [HALF, 0, 0]));
      body.push(part(cone(0.08, 0.7, 4), dark, [0, 0.72, -0.7], 1, [-HALF - 0.7, 0, 0]));
      for (const s of [-1, 1]) glow.push(part(sphere(0.06, 0), 0xff40e0, [s * 0.1, 0.58, 0.5]));
      glow.push(part(sphere(0.05, 0), 0xff40e0, [0, 0.98, -0.92]));
      a.push(leg(dark, 1, 0.28, 0.3, 0.85, 0.05, 0.7), leg(dark, -1, -0.28, 0.3, 0.85, 0.05, 0.7));
      b.push(leg(dark, -1, 0.28, 0.3, 0.85, 0.05, 0.7), leg(dark, 1, -0.28, 0.3, 0.85, 0.05, 0.7));
      height = 0.8;
      break;
    }
    case 'spitter': {
      const skin = 0x1f625c, dark = 0x0e302d;
      body.push(part(sphere(0.5, 1), skin, [0, 0.72, -0.22], [0.95, 0.9, 1.05]));
      body.push(part(sphere(0.27, 1), dark, [0, 0.58, 0.42]));
      body.push(part(cyl(0.07, 0.12, 0.42, 6), dark, [0, 0.6, 0.72], 1, [HALF, 0, 0]));
      glow.push(part(sphere(0.33, 1), 0x30ffb0, [0, 0.98, -0.34], [1, 0.8, 1]));
      glow.push(part(sphere(0.07, 0), 0x30ffb0, [0, 0.6, 0.94]));
      a.push(leg(dark, 1, 0.2, 0.3, 0.6, 0.11), leg(dark, -1, -0.3, 0.3, 0.6, 0.11));
      b.push(leg(dark, -1, 0.2, 0.3, 0.6, 0.11), leg(dark, 1, -0.3, 0.3, 0.6, 0.11));
      height = 1.25;
      break;
    }
    case 'bloater': {
      const skin = 0x6e4c1c, dark = 0x33230c;
      body.push(part(sphere(0.68, 2), skin, [0, 0.82, 0], [1, 0.95, 1]));
      body.push(part(sphere(0.2, 1), dark, [0, 0.5, 0.62]));
      const spots: V3[] = [[0.42, 1.2, 0.25], [-0.36, 1.26, -0.2], [0.1, 1.44, -0.1], [-0.5, 0.86, 0.36], [0.52, 0.76, -0.36], [0, 1.0, -0.66], [0.05, 1.12, 0.6]];
      for (const p of spots) glow.push(part(sphere(0.17, 1), 0xffa020, p));
      a.push(leg(dark, 1, 0.25, 0.2, 0.45, 0.1, 0.8), leg(dark, -1, -0.25, 0.2, 0.45, 0.1, 0.8));
      b.push(leg(dark, -1, 0.25, 0.2, 0.45, 0.1, 0.8), leg(dark, 1, -0.25, 0.2, 0.45, 0.1, 0.8));
      height = 1.5;
      break;
    }
    case 'brute': {
      const hide = 0x6a2020, plate = 0x2a0c0c, horn = 0xd8c8a8;
      body.push(part(sphere(0.6, 1), hide, [0, 0.72, -0.05], [1.0, 0.82, 1.15]));
      for (let i = 0; i < 3; i++) body.push(part(box(0.8 - i * 0.12, 0.14, 0.34), plate, [0, 1.12 - i * 0.07, 0.3 - i * 0.36], 1, [0.25 - i * 0.3, 0, 0]));
      body.push(part(box(0.46, 0.34, 0.4), plate, [0, 0.52, 0.66]));
      for (const s of [-1, 1]) body.push(part(cone(0.08, 0.5, 5), horn, [s * 0.24, 0.78, 0.82], 1, [0.9, 0, -s * 0.35]));
      for (const s of [-1, 1]) glow.push(part(sphere(0.055, 0), 0xff7a18, [s * 0.13, 0.6, 0.87]));
      const thick = (x: number, z: number) => part(box(0.22, 0.52, 0.24), plate, [x, 0.26, z]);
      a.push(thick(0.42, 0.34), thick(-0.42, -0.36));
      b.push(thick(-0.42, 0.34), thick(0.42, -0.36));
      height = 1.25;
      break;
    }
    case 'boss': {
      const hide = 0x4a4a14, dark = 0x1e1e08, bone = 0xe0d8a0;
      body.push(part(sphere(0.6, 2), hide, [0, 0.8, -0.1], [1.1, 0.9, 1.3]));
      body.push(part(sphere(0.32, 1), dark, [0, 0.6, 0.72], [1.1, 0.9, 1]));
      for (let i = 0; i < 8; i++) {
        const t = (i / 8) * Math.PI * 2;
        body.push(part(cone(0.07, 0.6, 4), bone, [Math.sin(t) * 0.5, 1.28, Math.cos(t) * 0.55 - 0.1], 1, [Math.cos(t) * 0.6, 0, -Math.sin(t) * 0.6]));
      }
      for (const s of [-1, 1]) body.push(part(cone(0.07, 0.5, 4), bone, [s * 0.2, 0.42, 1.02], 1, [HALF, 0, -s * 0.3]));
      for (const s of [-1, 1]) for (let j = 0; j < 3; j++) glow.push(part(sphere(0.05, 0), 0xffff40, [s * (0.1 + j * 0.09), 0.7 + j * 0.06, 0.98 - j * 0.05]));
      for (let j = 0; j < 4; j++) glow.push(part(box(0.9 - j * 0.1, 0.05, 0.06), 0xc8c828, [0, 0.36, 0.3 - j * 0.28]));
      a.push(leg(dark, 1, 0.4, 0.3, 0.75, 0.13), leg(dark, -1, 0, 0.3, 0.8, 0.13), leg(dark, 1, -0.45, 0.3, 0.75, 0.13));
      b.push(leg(dark, -1, 0.4, 0.3, 0.75, 0.13), leg(dark, 1, 0, 0.3, 0.8, 0.13), leg(dark, -1, -0.45, 0.3, 0.75, 0.13));
      height = 1.6;
      break;
    }
  }
  return { body: mergeGeometries(body)!, legsA: mergeGeometries(a)!, legsB: mergeGeometries(b)!, glow: mergeGeometries(glow)!, height };
}

export interface RangerModel {
  root: THREE.Group;
  torso: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  gunArm: THREE.Group;
  muzzle: THREE.Mesh;
  shield: THREE.Mesh;
}

/** The lone space ranger. Faces -Z, stands on y = 0, about 1.7 m tall. */
export function buildRanger(): RangerModel {
  const armour = new THREE.MeshStandardMaterial({ color: 0xd9dde3, roughness: 0.55, metalness: 0.25, flatShading: true });
  const trim = new THREE.MeshStandardMaterial({ color: 0xe8631a, roughness: 0.6, flatShading: true });
  const under = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.8, flatShading: true });
  const metal = new THREE.MeshStandardMaterial({ color: 0x555b66, roughness: 0.4, metalness: 0.7, flatShading: true });
  const visorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.8, 2.4) });
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = true;
    return o;
  };

  const root = new THREE.Group();
  const torso = new THREE.Group();
  torso.position.y = 0.78;
  root.add(torso);

  torso.add(mesh(box(0.62, 0.56, 0.38), armour, 0, 0.3, 0));
  torso.add(mesh(box(0.64, 0.1, 0.4), trim, 0, 0.16, 0));
  torso.add(mesh(box(0.46, 0.2, 0.34), under, 0, -0.04, 0));
  torso.add(mesh(box(0.44, 0.5, 0.22), metal, 0, 0.34, 0.28)); // backpack
  torso.add(mesh(cyl(0.04, 0.04, 0.3, 5), trim, 0.16, 0.72, 0.3)); // antenna
  for (const s of [-1, 1]) torso.add(mesh(sphere(0.17, 0), trim, s * 0.4, 0.54, 0));
  // helmet
  torso.add(mesh(sphere(0.27, 1), armour, 0, 0.84, 0));
  const visor = mesh(sphere(0.2, 1), visorMat, 0, 0.84, -0.12);
  visor.scale.set(1.05, 0.6, 0.9);
  visor.castShadow = false;
  torso.add(visor);

  const makeLeg = (x: number) => {
    const g = new THREE.Group();
    g.position.set(x, 0.72, 0);
    g.add(mesh(box(0.22, 0.4, 0.26), under, 0, -0.2, 0));
    g.add(mesh(box(0.24, 0.34, 0.28), armour, 0, -0.52, 0));
    g.add(mesh(box(0.25, 0.1, 0.38), trim, 0, -0.67, -0.05));
    root.add(g);
    return g;
  };
  const legL = makeLeg(-0.17);
  const legR = makeLeg(0.17);

  const armL = new THREE.Group();
  armL.position.set(-0.4, 0.5, 0);
  armL.add(mesh(box(0.16, 0.44, 0.18), armour, 0, -0.2, 0));
  armL.rotation.x = -1.0;
  armL.rotation.z = -0.5;
  torso.add(armL);

  const gunArm = new THREE.Group();
  gunArm.position.set(0.4, 0.5, 0);
  const upper = mesh(box(0.16, 0.42, 0.18), armour, 0, -0.14, -0.12);
  upper.rotation.x = -1.2;
  gunArm.add(upper);
  gunArm.add(mesh(box(0.14, 0.2, 0.86), metal, -0.08, -0.16, -0.62));
  gunArm.add(mesh(box(0.1, 0.12, 0.3), under, -0.08, -0.32, -0.5));
  gunArm.add(mesh(cyl(0.045, 0.045, 0.3, 6).rotateX(HALF), metal, -0.08, -0.12, -1.16));
  gunArm.add(mesh(cyl(0.06, 0.07, 0.16, 6).rotateX(HALF), trim, -0.08, -0.28, -0.98)); // flashlight
  const lens = mesh(cyl(0.05, 0.05, 0.02, 8).rotateX(HALF), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 2.6) }), -0.08, -0.28, -1.07);
  lens.castShadow = false;
  gunArm.add(lens);
  torso.add(gunArm);

  const muzzle = new THREE.Mesh(
    sphere(0.22, 1),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  muzzle.position.set(-0.08, -0.12, -1.4);
  gunArm.add(muzzle);

  const shield = new THREE.Mesh(
    sphere(1.15, 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.6, 1.4), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, wireframe: true }),
  );
  shield.position.y = 0.9;
  shield.visible = false;
  root.add(shield);

  return { root, torso, legL, legR, armL, gunArm, muzzle, shield };
}

export interface TurretModel {
  root: THREE.Group;
  head: THREE.Group;
}

/** Sentry gun. Head faces +Z. */
export function buildTurret(): TurretModel {
  const metal = new THREE.MeshStandardMaterial({ color: 0x6a707c, roughness: 0.45, metalness: 0.6, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: 0.7, flatShading: true });
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.5, 0.2) });
  const root = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const l = new THREE.Mesh(box(0.08, 0.5, 0.08), dark);
    const t = (i / 3) * Math.PI * 2;
    l.position.set(Math.sin(t) * 0.28, 0.22, Math.cos(t) * 0.28);
    l.rotation.set(Math.cos(t) * 0.5, 0, -Math.sin(t) * 0.5);
    root.add(l);
  }
  const post = new THREE.Mesh(cyl(0.09, 0.12, 0.4, 6), metal);
  post.position.y = 0.55;
  root.add(post);
  const head = new THREE.Group();
  head.position.y = 0.85;
  head.add(new THREE.Mesh(box(0.36, 0.26, 0.5), metal));
  for (const s of [-1, 1]) {
    const brl = new THREE.Mesh(cyl(0.04, 0.04, 0.6, 6).rotateX(HALF), dark);
    brl.position.set(s * 0.09, 0, 0.5);
    head.add(brl);
  }
  const eye = new THREE.Mesh(sphere(0.06, 0), lamp);
  eye.position.set(0, 0.17, 0.1);
  head.add(eye);
  root.add(head);
  root.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  return { root, head };
}

/** A floating text label rendered to a canvas, for pickup beacons. */
export function labelSprite(text: string, color: number): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 64;
  const g = cv.getContext('2d')!;
  const css = '#' + color.toString(16).padStart(6, '0');
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = css;
  g.shadowBlur = 12;
  g.fillStyle = css;
  g.fillText(text, 128, 34);
  g.shadowBlur = 0;
  g.fillStyle = '#fff';
  g.globalAlpha = 0.6;
  g.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(2.6, 0.65, 1);
  return sp;
}

/** Splat-shaped alpha texture shared by all blood decals. */
export function splatTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff';
  const blob = (x: number, y: number, r: number) => {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  blob(64, 64, 26);
  for (let i = 0; i < 16; i++) {
    const t = Math.random() * Math.PI * 2;
    const d = 14 + Math.random() * 34;
    blob(64 + Math.cos(t) * d, 64 + Math.sin(t) * d, 4 + Math.random() * 12 * (1 - d / 60));
  }
  const tex = new THREE.CanvasTexture(cv);
  return tex;
}
