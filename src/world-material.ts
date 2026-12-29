import * as THREE from 'three';
import { TILE, type WorldTextures } from './world-textures';

/**
 * The one stone material that the ground, the boulders and the loose stones
 * share. Tiles are projected along the three axes of the rock's own frame and
 * blended by the normal, so there are no poles, no seams, and a boulder's grain
 * continues the ground's.
 */

const VERTEX_HEAD = /* glsl */ `
attribute vec3 aGlow; attribute vec3 aCrack; attribute vec2 aMat;
varying vec3 vGlow; varying vec3 vCrack; varying vec2 vMat; varying vec3 vRock; varying vec3 vRockN;
`;
const VERTEX_BODY = /* glsl */ `#include <begin_vertex>
vGlow = aGlow; vCrack = aCrack; vMat = aMat; vRock = position; vRockN = objectNormal;
#ifdef USE_INSTANCING
  vRock = (instanceMatrix * vec4(position, 1.0)).xyz;
  vRockN = normalize(mat3(instanceMatrix) * objectNormal);
#endif
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform float uPulse; uniform sampler2D uMacro; uniform sampler2D uGrit; uniform sampler2D uBedrock; uniform mat3 normalMatrix;
varying vec3 vGlow; varying vec3 vCrack; varying vec2 vMat; varying vec3 vRock; varying vec3 vRockN;

float crackHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float crackNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(crackHash(i), crackHash(i + vec3(1, 0, 0)), f.x), mix(crackHash(i + vec3(0, 1, 0)), crackHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(crackHash(i + vec3(0, 0, 1)), crackHash(i + vec3(1, 0, 1)), f.x), mix(crackHash(i + vec3(0, 1, 1)), crackHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
/** Reads a tile along each axis that matters; adds the slope to 'g' and returns tone and crevice. */
vec2 tri(sampler2D map, vec3 p, vec3 dx, vec3 dy, vec3 w, float amount, inout vec3 g) {
  vec2 tone = vec2(0.0);
  if (w.x > 0.01) { vec4 t = textureGrad(map, p.yz, dx.yz, dy.yz); g.yz += (t.xy - 0.5) * 4.0 * w.x * amount; tone += t.zw * w.x; }
  if (w.y > 0.01) { vec4 t = textureGrad(map, p.xz + 0.37, dx.xz, dy.xz); g.xz += (t.xy - 0.5) * 4.0 * w.y * amount; tone += t.zw * w.y; }
  if (w.z > 0.01) { vec4 t = textureGrad(map, p.xy + 0.71, dx.xy, dy.xy); g.xy += (t.xy - 0.5) * 4.0 * w.z * amount; tone += t.zw * w.z; }
  return tone;
}
`;

const scaled = (map: string, metres: number, order: string, amount: string, slope: string) => {
  const k = (1 / metres).toFixed(5);
  const of = (v: string) => `${v}${order} * ${k}`;
  return `tri(${map}, ${of('vRock')}, ${of('rkDx')}, ${of('rkDy')}, rkW${order}, ${amount}, ${slope})`;
};

const SURFACE = /* glsl */ `#include <color_fragment>
vec3 rkN = normalize(vRockN), rkUp = normalize(vRock);
// Where one axis clearly dominates, the others are skipped altogether.
vec3 rkW = max(abs(rkN) - 0.42, 0.0);
rkW *= rkW; rkW /= rkW.x + rkW.y + rkW.z;
vec3 rkDx = dFdx(vRock), rkDy = dFdy(vRock), rkSlope = vec3(0.0);
vec2 rkMacro = ${scaled('uMacro', TILE.macro, '', '1.25 - 0.8 * vMat.x', 'rkSlope')};
// Dust settles on whatever faces up and in the hollows of the bedrock, and leaves the steep parts bare.
float rkTilt = 1.0 - dot(rkN, rkUp);
float rkBare = clamp(vMat.x * 0.85 + smoothstep(0.03, 0.2, rkTilt) * 0.6 - 0.5 * (1.0 - smoothstep(0.02, 0.22, rkTilt)) * vMat.x, 0.0, 1.0) + (rkMacro.x - 0.5) * 0.35;
vec2 rkBed = vec2(0.5), rkGrit = vec2(0.5);
vec3 rkSlopeA = vec3(0.0), rkSlopeB = vec3(0.0);
if (rkBare > 0.07) {
  rkBed = ${scaled('uBedrock', TILE.rock, '.zxy', '1.0', 'rkSlopeB')};
  rkSlopeB = rkSlopeB.yzx;
}
rkBare = smoothstep(0.32, 0.68, rkBare + (rkBed.y - 0.55) * 0.55);
if (rkBare < 0.99) rkGrit = ${scaled('uGrit', TILE.grit, '', '1.0', 'rkSlopeA')};
rkSlope += mix(rkSlopeA, rkSlopeB, rkBare);
vec2 rkTone = mix(rkGrit, rkBed, rkBare);
float rkCavity = clamp(rkTone.y * 1.25, 0.0, 1.0);
diffuseColor.rgb *= mix(vec3(1.0), vec3(0.80, 0.76, 0.73), rkBare) * (0.35 + 1.3 * rkTone.x) * (0.45 + 1.1 * rkMacro.x) * (0.45 + 0.55 * rkCavity);
// Strata: beds of darker and rustier stone laid bare on the slopes.
float rkBed1 = sin(length(vRock) * 11.0 + rkMacro.x * 5.0) * 0.5 + 0.5;
diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.62, 0.57, 0.55), vec3(1.2, 1.08, 0.98), rkBed1), rkBare * 0.7);

float rkMelt = max(vCrack.r, max(vCrack.g, vCrack.b));
vec3 rkFire = vec3(0.0);
if (rkMelt > 0.01) {
  vec3 q = vRock * 0.85 + 0.35 * vec3(crackNoise(vRock * 2.1), crackNoise(vRock * 2.1 + 9.0), crackNoise(vRock * 2.1 + 21.0));
  q += rkSlope * 0.035;
  float d = abs(crackNoise(q) - 0.5), d2 = abs(crackNoise(q * 2.3 + 40.0) - 0.5) * 1.5;
  float live = smoothstep(0.3, 0.72, crackNoise(vRock * 1.3 + 60.0));
  float width = 0.010 + 0.016 * live;
  float core = exp(-pow(d / width, 2.0)) * (0.25 + live) + 0.45 * exp(-pow(d2 / 0.013, 2.0)) * live;
  float heat = exp(-d / 0.05) * (0.3 + 0.7 * live);
  // The hottest part of a fissure is nearly white; its light spills over the lips and the ground is scorched beside it.
  rkFire = vCrack * (core * 2.6 + heat * 0.16 * (0.4 + rkTone.x)) + vec3(rkMelt) * pow(core, 3.0) * 0.35;
  diffuseColor.rgb *= 1.0 - 0.65 * exp(-d / 0.06) * min(1.0, rkMelt * 1.5);
}
rkN = normalize(rkN - (rkSlope - dot(rkSlope, rkN) * rkN));
`;

/**
 * Most of the many lights reach only part of the ground, so the others are
 * dropped before the costly part. Dry stone barely shines: phones do without
 * the highlights altogether.
 */
const lighting = (high: boolean) => /* glsl */ `#include <lights_physical_pars_fragment>
void rockDirect(const in IncidentLight light, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 cc, const in PhysicalMaterial m, inout ReflectedLight sum) {
  float facing = dot(n, light.direction);
  if (facing <= 0.0 || max(light.color.r, max(light.color.g, light.color.b)) < 0.002) return;
  ${high ? 'RE_Direct_Physical(light, p, n, v, cc, m, sum);' : 'sum.directDiffuse += facing * light.color * BRDF_Lambert(m.diffuseColor);'}
}
#undef RE_Direct
#define RE_Direct rockDirect
`;

export function rockMaterial(tex: WorldTextures, pulse: { value: number }, high: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  mat.customProgramCacheKey = () => `rock-${high}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uPulse: pulse,
      uMacro: { value: tex.macro.texture },
      uGrit: { value: tex.grit.texture },
      uBedrock: { value: tex.rock.texture },
    });
    sh.vertexShader = VERTEX_HEAD + sh.vertexShader.replace('#include <begin_vertex>', VERTEX_BODY);
    sh.fragmentShader = FRAGMENT_HEAD + sh.fragmentShader
      .replace('#include <color_fragment>', SURFACE)
      .replace('#include <lights_physical_pars_fragment>', lighting(high))
      // One blurred lookup of the surroundings is enough for stone that does not shine.
      .replace('#include <lights_fragment_maps>', high ? '#include <lights_fragment_maps>' : 'irradiance += getIBLIrradiance(geometryNormal);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.97, 0.74, rkBare) - 0.12 * (rkTone.x - 0.5);')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normalMatrix * rkN);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += (vGlow * diffuseColor.rgb * 5.0 * rkCavity + rkFire) * uPulse;')
      .replace('#include <aomap_fragment>', `
        float rkOpen = vMat.y * (0.4 + 0.6 * rkCavity);
        reflectedLight.indirectDiffuse *= rkOpen;
        reflectedLight.indirectSpecular *= rkOpen * rkOpen;
        reflectedLight.directDiffuse *= 0.55 + 0.45 * vMat.y;`);
  };
  return mat;
}

/**
 * Crystal: a glossy skin over a core that glows from the root up. Real
 * transmission would mean drawing the scene twice, so depth is suggested by
 * veins that shift with the view and by edges that catch the surroundings.
 */
export function crystalMaterial(pulse: { value: number }): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({ roughness: 0.09, ior: 2.1, flatShading: true, envMapIntensity: 1.6 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uPulse = pulse;
    sh.vertexShader = `varying vec3 vLocal; varying vec3 vEyeDir;\n${sh.vertexShader}`.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vLocal = position;
      vEyeDir = (transpose(mat3(modelViewMatrix * instanceMatrix)) * mvPosition.xyz);`,
    );
    sh.fragmentShader = `uniform float uPulse; varying vec3 vLocal; varying vec3 vEyeDir;
      float veins(vec3 p) { return sin(p.x * 41.0 + sin(p.y * 9.0) * 2.0) * sin(p.z * 37.0 + sin(p.y * 13.0 + 1.0) * 2.0); }
      ${sh.fragmentShader}`
      .replace('#include <color_fragment>', 'vec3 tint = vColor.rgb; diffuseColor.rgb = tint * 0.12;')
      .replace(
        '#include <emissivemap_fragment>',
        `vec3 inward = normalize(vEyeDir) * 0.09;
        float vein = max(0.0, 0.6 * veins(vLocal + inward) + 0.4 * veins(vLocal + inward * 2.2));
        float facing = saturate(dot(normal, normalize(vViewPosition)));
        float root = 1.0 - smoothstep(0.0, 1.0, vLocal.y);
        float core = facing * facing * (0.16 + 1.05 * root * root);
        totalEmissiveRadiance += (tint * (core + 0.30 * vein * (0.3 + root) + 0.05) + vec3(0.25) * dot(tint, vec3(0.33)) * core * root) * 1.7 * uPulse;`,
      )
      // The torch and the crystals' own lamp mirror in the facets; unchecked, one glint would bloom over half the picture.
      .replace('#include <aomap_fragment>', 'reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.6));');
  };
  return mat;
}
