import * as THREE from 'three';
import { R } from './config';

/**
 * Time of day. The rock spins under a sky that stands still; because play
 * happens in the rock's frame, it is the sky that is turned here instead.
 * Everything that depends on the hour reads the one shared `daylight` state.
 */

/** Seconds the rock takes to turn once. */
export const DAY_LENGTH = 210;
/** The spin axis, the same in the frames of the rock and of the sky. */
export const SPIN_AXIS = new THREE.Vector3(0.851, 0.4226, 0.3115).normalize();
/** Direction of the sun in the sky's own frame. */
export const SUN_DIR = new THREE.Vector3(-0.55, 0.35, 0.75).normalize();
/** Phase 0 is noon at this point, which is where a run starts. */
export const NOON_AT = new THREE.Vector3(0, 1, 0);
/** Runs start in the morning, with the sun well up and most of the day ahead. */
export const MORNING = 0.84;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const smooth = THREE.MathUtils.smoothstep;
const mix = THREE.MathUtils.lerp;

/** Angle about the axis that carries the sun to its highest point over NOON_AT. */
const NOON_TURN = (() => {
  _a.copy(SUN_DIR).projectOnPlane(SPIN_AXIS).normalize();
  _b.copy(NOON_AT).projectOnPlane(SPIN_AXIS).normalize();
  return Math.atan2(SPIN_AXIS.dot(new THREE.Vector3().crossVectors(_a, _b)), _a.dot(_b));
})();

const wrap = (x: number) => x - Math.floor(x);

/** Rotation that takes the sky's frame to the rock's at `phase`: 0 noon, 0.25 dusk, 0.5 midnight, 0.75 dawn at the start point. */
export function skyTurn(phase: number, out: THREE.Quaternion): THREE.Quaternion {
  return out.setFromAxisAngle(SPIN_AXIS, NOON_TURN - wrap(phase) * Math.PI * 2);
}

const _q = new THREE.Quaternion();
/** Direction of the sun in the rock's frame. */
export function sunAt(phase: number, out: THREE.Vector3): THREE.Vector3 {
  return out.copy(SUN_DIR).applyQuaternion(skyTurn(phase, _q));
}

/** Sine of the sun's height over the horizon at the point `p` (unit) of the rock: 1 overhead, 0 on the horizon. */
export const elevation = (p: THREE.Vector3, sun: THREE.Vector3): number => p.dot(sun);

/** How much daylight there is around a point, 0 at night to 1 in full day. Never falls as the sun climbs. */
export const daylightAt = (elev: number): number => smooth(elev, -0.17, 0.36);

/**
 * Every light and least-light level by time of day, [night, day]. Night values
 * are as low as they are so that whatever the torch does not reach stays hidden.
 */
export const LEVEL = {
  exposure: [1.1, 0.7],
  /** the surroundings as reflected and ambient light */
  ambient: [0.02, 2.2],
  /** light thrown back by the ground */
  bounce: [0, 2.6],
  /** soft light on the ranger */
  halo: [1.5, 5],
  /** its reach in metres; at night it must not show the ground around */
  haloReach: [5.5, 13],
  /** the giant's glow; it only reaches where the giant is up */
  shine: [0.035, 0.5],
  torch: [135, 22],
  /** dust in the torch's beam */
  beam: [1.25, 0.05],
  /** pools of light round the crystals */
  crystals: [0.3, 1],
  /** ambient floor of smoke and dust */
  floor: [0.002, 0.16],
  /** sky light caught by the edges of characters, own light of spilt blood, dust of shock fronts */
  rim: [0.02, 1],
  haze: [0.1, 1],
  stars: [1.1, 0.55],
  /** brightness above which the picture glows */
  bloom: [1.1, 2.6],
} satisfies Record<string, [night: number, day: number]>;

type Levels = { -readonly [K in keyof typeof LEVEL]: number };

export class Daylight {
  /** seconds since noon at NOON_AT */
  private time = MORNING * DAY_LENGTH;
  /** sky frame to rock frame */
  readonly turn = new THREE.Quaternion();
  /** direction of the sun in the rock's frame */
  readonly sun = new THREE.Vector3();
  /** sine of the sun's height where the ranger stands */
  elevation = 0;
  /** daylight around the ranger, 0..1; follows the ranger with a slight delay, as eyes would */
  day = 1;
  readonly level = {} as Levels;
  /** Shared by the shaders that need them. */
  readonly uniforms = {
    floor: { value: 0 },
    rim: { value: 1 },
    haze: { value: 1 },
    stars: { value: 1 },
    beam: { value: 1 },
    /** 1 while the sun is low, where the dust reddens it */
    warm: { value: 0 },
  };

  constructor() {
    this.setPhase(MORNING, NOON_AT);
  }

  get phase(): number {
    return wrap(this.time / DAY_LENGTH);
  }

  /** Advance by `dt` seconds of game time, seen from `p`. Without game time nothing moves. */
  advance(dt: number, p: THREE.Vector3): void {
    this.time = (this.time + dt) % DAY_LENGTH;
    this.look(p, 1 - Math.exp(-3 * dt));
  }

  /** Jump to a time of day, with no transition. */
  setPhase(phase: number, p: THREE.Vector3): void {
    this.time = wrap(phase) * DAY_LENGTH;
    this.look(p, 1);
  }

  private look(p: THREE.Vector3, follow: number): void {
    skyTurn(this.phase, this.turn);
    this.sun.copy(SUN_DIR).applyQuaternion(this.turn);
    this.elevation += (elevation(p, this.sun) - this.elevation) * follow;
    const e = this.elevation;
    const d = (this.day = daylightAt(e));
    for (const k of Object.keys(LEVEL) as (keyof Levels)[]) this.level[k] = mix(LEVEL[k][0], LEVEL[k][1], d);
    const { uniforms: u, level: l } = this;
    u.floor.value = l.floor;
    u.rim.value = l.rim;
    u.haze.value = l.haze;
    u.stars.value = l.stars;
    u.beam.value = l.beam;
    u.warm.value = 1 - smooth(e, 0.05, 0.42);
  }
}

export const daylight = new Daylight();

/**
 * Teach every lit material that the rock blocks the sun and the giant. Shadow
 * maps do this in detail where there are any; without this, whatever does not
 * receive shadows would be lit from below at night. The test is the shadow of
 * a sphere: how far the ray toward the light passes from the rock's centre.
 */
const FIND = 'getDirectionalLightInfo( directionalLight, directLight );';
const chunk = THREE.ShaderChunk.lights_fragment_begin;
if (!chunk.includes(FIND)) throw new Error('directional light loop not found');
THREE.ShaderChunk.lights_fragment_begin = chunk.replace(FIND, `${FIND}
		{
			vec3 fromCore = geometryPosition - ( viewMatrix * vec4( 0.0, ${(-R).toFixed(1)}, 0.0, 1.0 ) ).xyz;
			float toward = dot( fromCore, directLight.direction );
			if ( toward < 0.0 ) {
				float reach = min( length( fromCore ), ${R.toFixed(1)} );
				directLight.color *= smoothstep( reach - 0.6, reach - 0.05, length( fromCore - toward * directLight.direction ) );
			}
		}`);
