import * as THREE from 'three';
import { R } from './config';
import { SUN_DIR, daylight } from './daylight';
import type { WorldTextures } from './world-textures';

/** All directions here are in the sky's own frame; see daylight.ts. The giant stands nearly opposite the sun. */
export const GIANT_DIR = new THREE.Vector3(0.42, -0.02, -1).normalize();
/** Pole of the great circle that the Milky Way follows. */
export const BAND = new THREE.Vector3(0.4, 0.75, 0.5).normalize();
/** The giant is painted as if the sun stood further round than it does, so that its night side shows. */
const GIANT_SUN = SUN_DIR.clone().addScaledVector(new THREE.Vector3(-0.95, 0.35, -0.55), 0.95).normalize();
const GIANT_R = 48;
const RING_IN = 60;
const RING_OUT = 108;

const OUT = '#include <tonemapping_fragment>\n#include <colorspace_fragment>';

/** What reflections and ambient light see: a dim version of the sky, brighter where the sun's glare and the giant are. */
export function surroundings(): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(
    new THREE.SphereGeometry(10, 48, 32),
    new THREE.ShaderMaterial({
      uniforms: { uSun: { value: SUN_DIR }, uGiant: { value: GIANT_DIR }, uBand: { value: BAND } },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; uniform vec3 uGiant; uniform vec3 uBand; varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float s = dot(d, uSun), g = dot(d, uGiant), b = dot(d, uBand);
          vec3 c = vec3(0.045, 0.055, 0.085);
          c += vec3(0.16, 0.24, 0.40) * pow(0.5 + 0.5 * s, 3.0);
          c += vec3(0.8, 0.95, 1.2) * smoothstep(0.90, 1.0, s);
          c += vec3(0.24, 0.14, 0.10) * pow(0.5 + 0.5 * g, 3.0);
          c += vec3(1.9, 1.05, 0.62) * smoothstep(0.975, 0.99, g);
          c += vec3(0.10, 0.09, 0.12) * exp(-b * b * 22.0);
          gl_FragColor = vec4(c, 1.0);
        }`,
      side: THREE.BackSide,
    }),
  ));
  return scene;
}

function buildStars(world: THREE.Group, rnd: () => number, scale: { value: number }): void {
  const N = 9000;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N);
  const v = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1, t = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    v.set(s * Math.cos(t), u, s * Math.sin(t));
    // Two thirds of the stars crowd toward the galactic band.
    if (i % 3) v.addScaledVector(BAND, -v.dot(BAND) * (0.6 + 0.38 * rnd())).normalize();
    v.multiplyScalar(400).toArray(pos, i * 3);
    // Each magnitude step has about two and a half times as many stars as the one above it.
    const flux = Math.min(26, 0.19 * Math.pow(1 - rnd() * 0.9995, -0.66));
    const temp = rnd();
    if (temp < 0.12) c.setRGB(1, 0.62, 0.38);
    else if (temp < 0.35) c.setRGB(1, 0.86, 0.68);
    else if (temp < 0.75) c.setRGB(1, 0.97, 0.94);
    else c.setRGB(0.7, 0.82, 1);
    size[i] = 1.25 + Math.min(1.9, flux * 0.22);
    c.multiplyScalar(flux / (0.55 * size[i])).toArray(col, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const stars = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { uScale: scale, uStars: daylight.uniforms.stars },
    // Sized by the picture's height, so stars stay equally fine on every display.
    vertexShader: /* glsl */ `
      attribute vec3 aColor; attribute float aSize; uniform float uScale; varying vec3 vCol;
      void main() {
        vCol = aColor;
        gl_PointSize = max(1.0, aSize * max(1.0, uScale / 700.0)) + 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uStars; varying vec3 vCol;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vCol * exp(-r * r * 4.5) * uStars, 1.0);
        ${OUT}
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  }));
  // Everything see-through in the sky comes before the game's own effects, which would otherwise be painted over.
  stars.renderOrder = -5;
  stars.frustumCulled = false;
  world.add(stars);
}

const RING_GLSL = /* glsl */ `
float ringHash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float ringNoise(float x) { float i = floor(x), f = fract(x); return mix(ringHash(i), ringHash(i + 1.0), f * f * (3.0 - 2.0 * f)); }
/** How much light the rings stop at 'k', 0 at the inner edge and 1 at the outer. */
float ringDensity(float k) {
  float fine = 0.45 * ringNoise(k * 38.0) + 0.3 * ringNoise(k * 97.0 + 5.0) + 0.25 * ringNoise(k * 260.0 + 9.0);
  float d = mix(0.18, 0.95, smoothstep(0.10, 0.34, k)) * (0.35 + 0.95 * fine);
  d *= 1.0 - 0.95 * smoothstep(0.585, 0.60, k) * (1.0 - smoothstep(0.655, 0.67, k));
  d *= mix(1.0, 0.62, smoothstep(0.66, 0.68, k)) * (1.0 - 0.9 * smoothstep(0.885, 0.89, k) * (1.0 - smoothstep(0.90, 0.905, k)));
  return clamp(d, 0.0, 1.0) * smoothstep(0.0, 0.05, k) * (1.0 - smoothstep(0.97, 1.0, k));
}`;

function buildGiant(world: THREE.Group, tex: WorldTextures): void {
  const giant = new THREE.Group();
  giant.position.copy(GIANT_DIR).multiplyScalar(300);
  giant.rotation.set(0.45, 0.2, 0.35);
  giant.updateMatrix();
  // Both shaders work in the giant's own frame.
  const local = (v: THREE.Vector3) => v.clone().transformDirection(giant.matrix.clone().invert());
  const uniforms = {
    uMap: { value: tex.giant.texture },
    uSun: { value: local(GIANT_SUN) },
    uEye: { value: local(GIANT_DIR.clone().negate()) },
  };
  const consts = `const float GR = ${GIANT_R.toFixed(1)}, RI = ${RING_IN.toFixed(1)}, RO = ${RING_OUT.toFixed(1)};`;
  giant.add(new THREE.Mesh(new THREE.SphereGeometry(GIANT_R, 96, 64), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec3 vN; varying vec2 vUv; void main() { vN = normal; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform vec3 uSun; uniform vec3 uEye; varying vec3 vN; varying vec2 vUv;
      ${consts}
      ${RING_GLSL}
      void main() {
        vec3 n = normalize(vN);
        float day = dot(n, uSun), view = max(0.0, dot(n, uEye));
        // The low sun reddens through the haze at the terminator.
        vec3 light = smoothstep(vec3(-0.10, -0.04, -0.01), vec3(0.42, 0.5, 0.58), vec3(day)) * max(0.0, day + 0.12);
        // Shadow of the rings: follow the light back to the ring plane.
        float t = -n.y * GR / uSun.y;
        if (t > 0.0) {
          float k = (length(n.xz * GR + uSun.xz * t) - RI) / (RO - RI);
          if (k > 0.0 && k < 1.0) light *= 1.0 - 0.8 * ringDensity(k);
        }
        vec3 c = texture2D(uMap, vUv).rgb * light * mix(vec3(0.30, 0.22, 0.18), vec3(1.0), pow(view, 0.55)) * 1.05;
        float rim = pow(1.0 - view, 4.0);
        c += vec3(0.42, 0.33, 0.30) * rim * smoothstep(-0.15, 0.5, day) + vec3(0.0035, 0.0025, 0.003);
        gl_FragColor = vec4(c, 1.0);
        ${OUT}
      }`,
  })));
  // A thin shell of haze above the clouds softens the limb.
  const air = new THREE.Mesh(new THREE.SphereGeometry(GIANT_R * 1.035, 96, 64), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec3 vN; void main() { vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform vec3 uSun; uniform vec3 uEye; varying vec3 vN;
      void main() {
        vec3 n = normalize(vN);
        // 0 at the edge of the shell, 1 where it meets the limb of the planet behind it.
        float depth = clamp(-dot(n, uEye) / 0.26, 0.0, 1.0);
        gl_FragColor = vec4(vec3(0.75, 0.52, 0.42) * depth * depth * depth * smoothstep(-0.2, 0.5, dot(n, uSun)) * 0.55, 1.0);
        ${OUT}
      }`,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  air.renderOrder = -4;
  giant.add(air);
  const rings = new THREE.Mesh(new THREE.RingGeometry(RING_IN, RING_OUT, 192, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform vec3 uSun; varying vec3 vP;
      ${consts}
      ${RING_GLSL}
      void main() {
        float k = (length(vP) - RI) / (RO - RI), d = ringDensity(k);
        float along = dot(vP, uSun), off = length(vP - uSun * along);
        float lit = along < 0.0 ? smoothstep(GR * 0.965, GR * 1.03, off) : 1.0;
        vec3 c = mix(vec3(0.60, 0.47, 0.36), vec3(0.92, 0.80, 0.66), ringNoise(k * 21.0 + 3.0)) * (0.02 + 0.62 * lit);
        gl_FragColor = vec4(c, d * 0.9);
        ${OUT}
      }`,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  }));
  rings.renderOrder = -3;
  giant.add(rings);
  world.add(giant);
}

function buildMoon(world: THREE.Group, tex: WorldTextures): void {
  const moon = new THREE.Mesh(new THREE.SphereGeometry(11, 48, 32), new THREE.ShaderMaterial({
    uniforms: { uMap: { value: tex.macro.texture }, uSun: { value: SUN_DIR } },
    vertexShader: 'varying vec3 vN; void main() { vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform vec3 uSun; varying vec3 vN;
      void main() {
        vec3 n = normalize(vN), w = pow(abs(n), vec3(5.0)), p = n * 0.42 + 0.3;
        w /= w.x + w.y + w.z;
        vec4 x = texture2D(uMap, p.yz), y = texture2D(uMap, p.xz), z = texture2D(uMap, p.xy);
        vec3 g = (vec3(0.0, x.xy) * w.x + vec3(y.x, 0.0, y.y) * w.y + vec3(z.xy, 0.0) * w.z - 0.5 * vec3(w.y + w.z, w.x + w.z, w.x + w.y)) * 3.0;
        float tone = x.z * w.x + y.z * w.y + z.z * w.z;
        float light = max(0.0, dot(normalize(n - (g - dot(g, n) * n)), uSun)) * smoothstep(-0.02, 0.12, dot(n, uSun));
        gl_FragColor = vec4(vec3(0.62, 0.63, 0.66) * (0.3 + tone) * light + 0.003, 1.0);
        ${OUT}
      }`,
  }));
  moon.position.set(-0.75, -0.25, -0.5).normalize().multiplyScalar(280);
  world.add(moon);
}

function buildSun(world: THREE.Group): void {
  const size = 150;
  const sun = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.ShaderMaterial({
    uniforms: { uWarm: daylight.uniforms.warm },
    vertexShader: 'varying vec2 vP; void main() { vP = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform float uWarm; varying vec2 vP;
      void main() {
        float r = length(vP), a = atan(vP.y, vP.x), edge = 1.0 - smoothstep(0.55, 1.0, r);
        float disc = 1.0 - smoothstep(0.036, 0.044, r);
        float glare = 0.011 / (r * r + 0.004) + 0.05 / (r + 0.05);
        // Diffraction spikes of a six-bladed aperture.
        float spikes = pow(abs(cos(a * 3.0 + 0.3)), 90.0) * 0.05 / (r + 0.03) + pow(abs(sin(a * 11.0) * cos(a * 7.0)), 14.0) * 0.015 / (r + 0.03);
        gl_FragColor = vec4(mix(vec3(20.0, 19.0, 17.5), vec3(20.0, 12.0, 6.5), uWarm) * disc + mix(vec3(0.85, 0.82, 0.80), vec3(1.0, 0.52, 0.24), uWarm) * (glare + spikes) * edge * 0.8, 1.0);
        ${OUT}
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  sun.position.copy(SUN_DIR).multiplyScalar(350);
  // The camera never leaves the rock, so facing its centre is close enough to facing the camera.
  sun.lookAt(0, 0, 0);
  sun.renderOrder = -4;
  world.add(sun);
}

export function buildSky(world: THREE.Group, rnd: () => number, tex: WorldTextures, scale: { value: number }): void {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), new THREE.ShaderMaterial({
    uniforms: { uSky: { value: tex.sky.texture }, uStars: daylight.uniforms.stars },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform samplerCube uSky; uniform float uStars; varying vec3 vDir;
      void main() {
        gl_FragColor = vec4(textureCube(uSky, vDir).rgb * uStars, 1.0);
        ${OUT}
        // Hides the steps between the darkest shades on 8-bit displays.
        gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  }));
  // Drawn after the rock and the giant, so that only open sky pays for it.
  sky.renderOrder = 1;
  world.add(sky);
  buildStars(world, rnd, scale);
  buildGiant(world, tex);
  buildMoon(world, tex);
  buildSun(world);
  buildHaze(world);
}

/**
 * Dust hanging above the ground, so the rock's silhouette stands out against space.
 * Brightness depends on how close the line of sight passes to the centre; the
 * colour turns from the sun's side to the giant's.
 */
function buildHaze(world: THREE.Group): void {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uR: { value: R }, uSun: { value: SUN_DIR }, uGiant: { value: GIANT_DIR }, uWarm: daylight.uniforms.warm, uHaze: daylight.uniforms.haze },
    vertexShader: /* glsl */ `
      varying vec3 vPos; varying vec3 vCam;
      void main() {
        vPos = position;
        vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uR; uniform float uWarm; uniform float uHaze; uniform vec3 uSun; uniform vec3 uGiant;
      varying vec3 vPos; varying vec3 vCam;
      void main() {
        vec3 ray = normalize(vPos - vCam);
        vec3 near = vCam - ray * dot(vCam, ray);
        float x = clamp((length(near) - (uR - 2.0)) / 8.5, 0.0, 1.0);
        float a = pow(1.0 - x, 3.6);
        vec3 dir = normalize(near);
        float high = dot(dir, uSun), sun = smoothstep(-0.12, 0.7, high), giant = smoothstep(-0.4, 0.9, dot(dir, uGiant));
        // Dust scatters mostly forward, so it is brightest when looking toward the light.
        float ahead = pow(max(0.0, dot(ray, uSun)), 6.0);
        // Over the line between day and night the light is red from its long way through the dust.
        float edge = smoothstep(-0.2, 0.05, high) * (1.0 - smoothstep(0.1, 0.5, high)) * (0.25 + 1.6 * ahead) * uWarm;
        vec3 lit = vec3(0.075, 0.12, 0.20) * (sun + 1.6 * ahead * sun) + vec3(0.42, 0.15, 0.05) * edge;
        gl_FragColor = vec4((lit + (vec3(0.005, 0.010, 0.02) + vec3(0.09, 0.034, 0.02) * giant) * uHaze) * a, 1.0);
        ${OUT}
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
  });
  const haze = new THREE.Mesh(new THREE.SphereGeometry(R + 6.7, 48, 32), mat);
  haze.renderOrder = -2;
  world.add(haze);
}
