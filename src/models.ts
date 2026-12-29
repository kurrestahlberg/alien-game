import * as THREE from 'three';

export { buildAlienGeometry, type AlienGeo } from './char-aliens';
export { buildRanger, poseRanger, type RangerModel } from './char-ranger';
export { buildTurret, type TurretModel } from './char-turret';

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
