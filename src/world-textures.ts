import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Every texture of the rock and the sky, painted by the GPU at load. A tile
 * holds the slope of a height field (in metres per metre) in red and green, a
 * brightness variation in blue and a crevice mask in alpha, so one lookup gives
 * the terrain shader all it needs.
 */

/** Width in metres that one repeat of each ground tile covers. */
export const TILE = { macro: 13, grit: 2.6, rock: 4.7 } as const;

const NOISE = /* glsl */ `
precision highp float; precision highp int;
varying vec2 vUv;
uint mixBits(uint x) {
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return x;
}
vec2 split(uint h) { return vec2(float(h & 0xffffu), float(h >> 16)) / 65535.0; }
/** Two random numbers for a lattice cell that repeats every 'per' cells. */
vec2 cell(vec2 p, float per, int seed) {
  uvec2 q = uvec2(mod(p, per));
  return split(mixBits(q.x + mixBits(q.y + mixBits(uint(seed)))));
}
vec2 cell3(vec3 p) {
  ivec3 q = ivec3(p) + 4096;
  return split(mixBits(uint(q.x) + mixBits(uint(q.y) + mixBits(uint(q.z)))));
}
float grad2(vec2 p, vec2 f, vec2 o, float per, int seed) {
  float a = cell(p + o, per, seed).x * 6.2831853;
  return dot(vec2(cos(a), sin(a)), f - o);
}
/** Tiling gradient noise, about -0.7..0.7. */
float noise(vec2 x, float per, int seed) {
  vec2 p = floor(x), f = x - p, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(grad2(p, f, vec2(0), per, seed), grad2(p, f, vec2(1, 0), per, seed), u.x),
             mix(grad2(p, f, vec2(0, 1), per, seed), grad2(p, f, vec2(1, 1), per, seed), u.x), u.y);
}
float fbm(vec2 uv, float per, int octaves, int seed) {
  float s = 0.0, a = 1.0;
  for (int i = 0; i < octaves; i++) { s += a * noise(uv * per, per, seed + i); a *= 0.5; per *= 2.0; }
  return s;
}
float ridged(vec2 uv, float per, int octaves, int seed) {
  float s = 0.0, a = 1.0;
  for (int i = 0; i < octaves; i++) { s += a * (1.0 - 2.0 * abs(noise(uv * per, per, seed + i))); a *= 0.5; per *= 2.0; }
  return s;
}
/** Value noise over space, 0..1. */
float noise3(vec3 x) {
  vec3 p = floor(x), f = x - p; f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(cell3(p).x, cell3(p + vec3(1, 0, 0)).x, f.x), mix(cell3(p + vec3(0, 1, 0)).x, cell3(p + vec3(1, 1, 0)).x, f.x), f.y),
             mix(mix(cell3(p + vec3(0, 0, 1)).x, cell3(p + vec3(1, 0, 1)).x, f.x), mix(cell3(p + vec3(0, 1, 1)).x, cell3(p + vec3(1, 1, 1)).x, f.x), f.y), f.z);
}
float fbm3(vec3 p, int octaves) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < octaves; i++) { s += a * noise3(p); a *= 0.5; p = p * 2.03 + 17.3; }
  return s;
}
`;

/** Turns `ground(uv)`, which returns (height in metres, tone, crevice), into the packed tile described above. */
const tile = (metres: number, body: string) => /* glsl */ `${NOISE}
const float T = ${metres.toFixed(3)};
${body}
void main() {
  vec3 g = ground(vUv);
  vec2 slope = vec2(dFdx(g.x) / dFdx(vUv.x), dFdy(g.x) / dFdy(vUv.y)) / T;
  gl_FragColor = vec4(clamp(slope * 0.25 + 0.5, 0.0, 1.0), clamp(g.yz, 0.0, 1.0));
}`;

/** Rolling dust pitted by small craters of many sizes and ages. */
const MACRO = tile(TILE.macro, /* glsl */ `
vec2 craters(vec2 uv, float per, int seed, float density) {
  vec2 x = uv * per, p = floor(x);
  float size = T / per, h = 0.0, tone = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = p + vec2(i, j), a = cell(c, per, seed), b = cell(c, per, seed + 77);
    if (b.x > density) continue;
    float r = mix(0.12, 0.42, a.x * a.x), fresh = mix(0.25, 1.0, b.y * b.y);
    vec2 d = x - c - 0.5 - (cell(c, per, seed + 31) - 0.5) * 0.7;
    float q = length(d) / r;
    q += 0.07 * sin(atan(d.y, d.x) * 5.0 + b.x * 90.0) * q;
    if (q > 1.7) continue;
    float fade = 1.0 - smoothstep(1.2, 1.7, q);
    float bowl = q < 1.0 ? (q * q - 1.0) * (1.0 - 0.25 * q * q) : 0.0;
    h += fresh * r * size * (0.46 * bowl + 0.15 * exp(-pow((q - 1.0) / 0.2, 2.0))) * fade;
    tone += fresh * (0.3 * exp(-pow((q - 1.05) / 0.25, 2.0)) - 0.22 * (1.0 - smoothstep(0.2, 0.9, q))) * fade;
  }
  return vec2(h, tone);
}
vec3 ground(vec2 uv) {
  vec2 c = craters(uv, 4.0, 11, 0.6) + craters(uv, 9.0, 23, 0.55) + craters(uv, 19.0, 37, 0.55) + craters(uv, 41.0, 53, 0.5);
  float roll = fbm(uv, 3.0, 6, 3), stain = fbm(uv + 0.37, 4.0, 5, 91);
  return vec3(c.x + roll * 0.3, 0.5 + c.y * 0.6 + stain * 0.5, 0.75 + c.y * 0.6 + roll * 0.3);
}`);

/** Regolith: coarse dust strewn with half-buried pebbles. */
const GRIT = tile(TILE.grit, /* glsl */ `
vec3 pebbles(vec2 uv, float per, int seed, float density) {
  vec2 x = uv * per + 0.16 * vec2(noise(uv * per * 3.0, per * 3.0, seed + 5), noise(uv * per * 3.0, per * 3.0, seed + 6)), p = floor(x);
  float size = T / per; vec3 best = vec3(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = p + vec2(i, j), a = cell(c, per, seed), b = cell(c, per, seed + 77);
    if (b.x > density) continue;
    float r = mix(0.13, 0.46, a.x * a.x * a.x), turn = a.y * 6.28;
    vec2 d = x - c - 0.5 - (cell(c, per, seed + 31) - 0.5) * 0.6;
    d = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * d; d.y *= 1.0 + b.y * 0.7;
    float q = length(d) / r;
    // The dust dips and darkens where it meets a stone.
    if (q < 1.0) { float h = r * size * 0.62 * sqrt(1.0 - q * q); if (h > best.x) best = vec3(h, (b.y - 0.42) * 0.55, 0.12 * (1.0 - q)); }
    else if (best.x == 0.0) best.z = min(best.z, -0.55 * (1.0 - smoothstep(1.0, 1.4, q)));
  }
  return best;
}
vec3 ground(vec2 uv) {
  vec3 p = pebbles(uv, 9.0, 11, 0.4) + pebbles(uv, 21.0, 23, 0.5) + pebbles(uv, 47.0, 37, 0.55);
  float dust = fbm(uv, 6.0, 6, 3), grain = noise(uv * 170.0, 170.0, 71);
  return vec3(p.x + dust * 0.045 + grain * 0.0035, 0.5 + p.y + dust * 0.22 + grain * 0.2, 0.78 + p.z + dust * 0.25);
}`);

/** Bedrock: broken into tilted plates by a network of cracks. */
const ROCK = tile(TILE.rock, /* glsl */ `
vec3 plates(vec2 uv, float per, int seed) {
  vec2 x = uv * per + 0.22 * vec2(fbm(uv, per, 4, seed + 5), fbm(uv, per, 4, seed + 9)), p = floor(x);
  float d1 = 9.0, d2 = 9.0; vec2 id = vec2(0), off = vec2(0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = p + vec2(i, j), d = x - c - 0.5 - (cell(c, per, seed) - 0.5) * 0.9;
    float l = length(d);
    if (l < d1) { d2 = d1; d1 = l; id = c; off = d; } else d2 = min(d2, l);
  }
  vec2 a = cell(id, per, seed + 41), b = cell(id, per, seed + 59);
  float open = smoothstep(0.0, 0.05 + 0.10 * b.x, d2 - d1);
  return vec3((T / per) * (dot(off, a - 0.5) * 1.15 + (b.x - 0.5) * 0.10 - (1.0 - open) * 0.05), (b.y - 0.5) * 0.3, open);
}
vec3 ground(vec2 uv) {
  vec3 a = plates(uv, 4.0, 11), b = plates(uv, 11.0, 29);
  float rough = ridged(uv, 7.0, 6, 3), grain = noise(uv * 150.0, 150.0, 71);
  return vec3(a.x * 0.8 + b.x + rough * 0.05 + grain * 0.003, 0.46 + a.y + b.y * 0.6 + (rough - 1.0) * 0.1 + grain * 0.16, 0.15 + 0.4 * a.z + 0.3 * b.z + rough * 0.08);
}`);

const FACE = /* glsl */ `
uniform vec3 uBand; varying vec3 vDir;
vec3 heaven(vec3 d) {
  vec3 warp = vec3(fbm3(d * 2.3 + 4.0, 4), fbm3(d * 2.3 + 31.0, 4), fbm3(d * 2.3 + 57.0, 4)) - 0.47;
  float lat = dot(d, uBand) + warp.x * 0.12;
  vec3 core = normalize(cross(uBand, vec3(0.3, 0.1, 1.0)));
  float bulge = smoothstep(-0.2, 1.0, dot(d, core));
  float band = exp(-pow(lat / mix(0.13, 0.24, bulge), 2.0));
  float cloud = fbm3(d * 5.0 + warp * 1.6, 6);
  float fine = fbm3(d * 26.0 + warp * 5.0, 4);
  // Dust lanes run along the middle of the band and break its light into islands.
  float lane = exp(-pow((lat + 0.02) / 0.075, 2.0)) * smoothstep(0.36, 0.6, fbm3(d * 7.0 + warp * 3.0 + 80.0, 5));
  vec3 star = mix(vec3(0.42, 0.55, 0.85), vec3(1.0, 0.78, 0.55), bulge * 0.85);
  vec3 c = star * band * (0.25 + 1.5 * smoothstep(0.3, 0.75, cloud)) * (0.35 + 1.3 * fine) * mix(0.11, 0.22, bulge);
  c *= 1.0 - 0.88 * lane;
  // Emission nebulae: hydrogen red and oxygen teal, faint, with torn edges.
  float red = smoothstep(0.5, 0.8, fbm3(d * 2.1 + warp * 2.2 + 11.0, 6)) * (0.35 + band);
  float teal = smoothstep(0.52, 0.82, fbm3(d * 1.9 + warp * 1.8 + 140.0, 6)) * (0.4 + 0.6 * band);
  c += vec3(0.115, 0.022, 0.034) * red * (0.35 + fine) + vec3(0.014, 0.052, 0.078) * teal * (0.35 + fine);
  return c + vec3(0.0011, 0.0014, 0.0024);
}
void main() { gl_FragColor = vec4(heaven(normalize(vDir)), 1.0); }`;

/** The giant's cloud tops, laid out like the uv of a SphereGeometry. */
const GIANT = /* glsl */ `${NOISE}
void main() {
  float ph = vUv.x * 6.2831853, th = (1.0 - vUv.y) * 3.14159265;
  vec3 d = vec3(-cos(ph) * sin(th), cos(th), sin(ph) * sin(th));
  float shear = noise3(vec3(d.y * 9.0, 3.0, 7.0));
  // Festoons: the flow is stretched along the bands and curls where neighbouring bands slide past each other.
  vec3 s = vec3(d.x * 3.0, d.y * 15.0, d.z * 3.0);
  vec3 w = vec3(fbm3(s + 5.0, 4), fbm3(s + 40.0, 4), fbm3(s * 2.0 + 90.0, 4)) - 0.47;
  float lat = d.y + w.x * 0.075 * (0.4 + shear) + w.z * 0.018;
  vec2 e = vec2((ph - 3.9) * sin(th) / 0.26, (d.y + 0.33) / 0.085);
  float storm = exp(-dot(e, e) * 1.2);
  lat += storm * 0.05 * sin(length(e) * 6.0 + atan(e.y, e.x));
  float bands = noise3(vec3(lat * 13.0 + 20.0, 1.5, 2.5)) * 0.62 + noise3(vec3(lat * 37.0 + 9.0, 5.5, 1.5)) * 0.28 + noise3(vec3(lat * 90.0, 8.5, 3.5)) * 0.1;
  float wisps = fbm3(vec3(d.x * 5.0, lat * 46.0, d.z * 5.0) + w * 3.0, 5);
  float t = clamp(bands + (wisps - 0.47) * 0.42, 0.0, 1.0);
  vec3 c = mix(vec3(0.17, 0.075, 0.045), vec3(0.42, 0.20, 0.105), smoothstep(0.22, 0.42, t));
  c = mix(c, vec3(0.66, 0.45, 0.28), smoothstep(0.40, 0.56, t));
  c = mix(c, vec3(0.84, 0.74, 0.58), smoothstep(0.56, 0.74, t));
  c = mix(c, vec3(0.62, 0.21, 0.10), storm * 0.75);
  c = mix(c, vec3(0.30, 0.25, 0.25) * (0.7 + wisps * 0.6), smoothstep(0.72, 0.97, abs(d.y)) * 0.75);
  gl_FragColor = vec4(c, 1.0);
}`;

const FLAT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Resolutions per preset: ground tiles, sky cube faces, the giant's height. */
const SIZES = { high: [1024, 512, 768], low: [512, 256, 256] } as const;

export class WorldTextures {
  readonly macro = ground('macro');
  readonly grit = ground('grit');
  readonly rock = ground('rock');
  readonly giant = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  readonly sky = new THREE.WebGLCubeRenderTarget(1, { type: THREE.HalfFloatType, depthBuffer: false });
  /** Prefiltered surroundings for image-based lighting. */
  env: THREE.WebGLRenderTarget | null = null;

  /** `band` is the pole of the galactic band; `surroundings` paints what reflections should see. */
  constructor(private band: THREE.Vector3, private surroundings: THREE.Scene) {
    this.giant.texture.wrapS = THREE.RepeatWrapping;
  }

  /** Paint everything. Runs at load, when the preset changes and after the browser has dropped the GL context. */
  bake(renderer: THREE.WebGLRenderer, high: boolean): void {
    const [tileSize, sky, giant] = SIZES[high ? 'high' : 'low'];
    const aniso = high ? Math.min(4, renderer.capabilities.getMaxAnisotropy()) : 1;
    const before = renderer.getRenderTarget();
    const paint = (rt: THREE.WebGLRenderTarget, w: number, h: number, fragmentShader: string) => {
      rt.setSize(w, h);
      rt.texture.anisotropy = aniso;
      const mat = new THREE.ShaderMaterial({ vertexShader: FLAT, fragmentShader, depthTest: false, depthWrite: false });
      const quad = new FullScreenQuad(mat);
      renderer.setRenderTarget(rt);
      quad.render(renderer);
      quad.dispose();
      mat.dispose();
    };
    paint(this.macro, tileSize, tileSize, MACRO);
    paint(this.grit, tileSize, tileSize, GRIT);
    paint(this.rock, tileSize, tileSize, ROCK);
    paint(this.giant, giant * 2, giant, GIANT);
    renderer.setRenderTarget(before);

    this.sky.setSize(sky, sky);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uBand: { value: this.band } },
      vertexShader: 'varying vec3 vDir; varying vec2 vUv; void main() { vUv = uv; vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: NOISE + FACE,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    });
    const ball = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), mat);
    const scene = new THREE.Scene();
    scene.add(ball);
    new THREE.CubeCamera(0.1, 50, this.sky).update(renderer, scene);
    ball.geometry.dispose();
    mat.dispose();

    this.env?.dispose();
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.env = pmrem.fromScene(this.surroundings, 0, 0.1, 50);
    pmrem.dispose();
  }
}

function ground(name: string): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  rt.texture.name = `ground-${name}`;
  return rt;
}

/** The flashlight's beam pattern: a hot centre, a dimmer spill, and the faint rings of a real reflector. */
export function torchTexture(size = 256): THREE.DataTexture {
  const px = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size) * 2 - 1, y = ((j + 0.5) / size) * 2 - 1;
      const d = Math.hypot(x, y), a = Math.atan2(y, x);
      const hot = Math.exp(-((d / 0.3) ** 2));
      const spill = 0.42 * (1 - THREE.MathUtils.smoothstep(d, 0.35, 0.98));
      const ring = 0.05 * Math.cos(d * 34 + Math.sin(a * 3) * 0.5) * Math.exp(-(((d - 0.45) / 0.22) ** 2));
      const v = Math.min(1, Math.max(0, hot * 0.62 + spill + ring));
      const o = (j * size + i) * 4;
      // The edge of the beam is a little warmer than its centre.
      px[o] = 255 * v;
      px[o + 1] = 255 * v * (1 - 0.06 * d);
      px[o + 2] = 255 * v * (1 - 0.2 * d);
      px[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(px, size, size);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
