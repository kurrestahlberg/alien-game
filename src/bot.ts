import { Vector3 } from 'three';
import type { Game } from './game';
import type { InputFrame } from './input';
import { arcDist, tangentToward } from './sphere';

const _t = new Vector3();
const _r = new Vector3();

export const emptyFrame = (): InputFrame => ({ mx: 0, my: 0, turn: 0, pitch: 0, fire: false, dash: false, cycle: 0, slot: -1, pause: false, confirm: false, mute: false });

/** A simple stand-in player for `?autoplay`, used to exercise the whole game unattended. */
export function botFrame(game: Game, dt: number, out: InputFrame): InputFrame {
  Object.assign(out, emptyFrame());
  _r.crossVectors(game.f, game.p);
  const foe = game.swarm.nearest(game.p, 30);
  let foeDist = Infinity;
  if (foe) {
    foeDist = arcDist(game.p, foe.n);
    tangentToward(game.p, foe.n, _t);
    const a = Math.atan2(_t.dot(_r), _t.dot(game.f));
    out.turn = Math.max(-4.5 * dt, Math.min(4.5 * dt, a));
    out.fire = Math.abs(a) < 0.12 + 0.5 / Math.max(1, foeDist) && foeDist < 16;
  }
  let near = 0;
  for (const a of game.swarm.list) if (arcDist(a.n, game.p) < 3.2) near++;
  out.dash = near >= 4;

  const sway = Math.sin(game.time * 0.7);
  if (foeDist < 5) {
    out.my = -0.9;
    out.mx = 0.45 * Math.sign(sway);
    return out;
  }
  let target: Vector3 | null = null;
  let best = 22;
  for (const k of game.pickups.list) {
    const d = arcDist(k.n, game.p);
    if (d < best) {
      best = d;
      target = k.n;
    }
  }
  if (target) {
    tangentToward(game.p, target, _t);
    out.mx = _t.dot(_r);
    out.my = _t.dot(game.f);
  } else {
    out.mx = 0.5 * Math.sign(sway);
    out.my = foe ? 0 : 0.5;
  }
  return out;
}
