import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DEPTH = /* glsl */ `
varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 uClip; uniform vec2 uTan;
/** Distance in front of the camera, in metres. */
float viewZ(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  return uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x));
}
vec3 viewPos(vec2 uv) { float z = viewZ(uv); return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }
float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

/** Darkens creases and the ground under things, from the depth buffer alone, at half resolution. */
const OCCLUSION = /* glsl */ `${DEPTH}
uniform vec2 uTexel;
const int SAMPLES = 10;
const float REACH = 0.75;
void main() {
  vec3 p = viewPos(vUv);
  // The sky is hundreds of metres away.
  if (p.z < -70.0) { gl_FragColor = vec4(1.0); return; }
  // Take the nearer neighbour on each axis, so that the normal does not bend at silhouettes.
  vec3 r = viewPos(vUv + vec2(uTexel.x, 0.0)) - p, l = p - viewPos(vUv - vec2(uTexel.x, 0.0));
  vec3 u = viewPos(vUv + vec2(0.0, uTexel.y)) - p, d = p - viewPos(vUv - vec2(0.0, uTexel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  vec2 reach = min(vec2(0.12), REACH / (-p.z * uTan * 2.0));
  float turn = dither(gl_FragCoord.xy) * 6.2831853, sum = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    float k = (float(i) + 0.5) / float(SAMPLES), a = turn + float(i) * 2.3999632;
    vec3 v = viewPos(vUv + vec2(cos(a), sin(a)) * reach * k) - p;
    float dist = dot(v, v);
    float near = max(0.0, 1.0 - dist / (REACH * REACH * 1.6));
    sum += near * max(0.0, dot(v, n) - 0.02 - 0.0015 * -p.z) / (sqrt(dist) + 0.05);
  }
  gl_FragColor = vec4(vec3(pow(max(0.0, 1.0 - 1.9 * sum / float(SAMPLES)), 1.4)), 1.0);
}`;

/** Averages out the sampling noise without letting shade leak across depth edges. */
const BLUR = /* glsl */ `${DEPTH}
uniform sampler2D tShade; uniform vec2 uTexel;
void main() {
  float z = viewZ(vUv), sum = 0.0, weight = 0.0;
  for (int j = -2; j <= 1; j++) for (int i = -2; i <= 1; i++) {
    vec2 uv = vUv + (vec2(i, j) + 0.5) * uTexel;
    float w = exp(-abs(viewZ(uv) - z) * 5.0) + 0.0001;
    sum += texture2D(tShade, uv).r * w; weight += w;
  }
  gl_FragColor = vec4(vec3(sum / weight), 1.0);
}`;

const COMBINE = /* glsl */ `${DEPTH}
uniform sampler2D tScene; uniform sampler2D tShade; uniform float uDay; uniform float uGlare;
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  float z = viewZ(vUv);
  if (z < 70.0) {
    // Things that glow are not darkened by their neighbours.
    float light = max(c.r, max(c.g, c.b));
    c *= mix(texture2D(tShade, vUv).r, 1.0, smoothstep(0.45 * uGlare, 1.45 * uGlare, light));
    c = mix(c, mix(vec3(0.0004, 0.0006, 0.0012), vec3(0.060, 0.070, 0.095), uDay), 1.0 - exp(-max(0.0, z - 9.0) * 0.016));
  }
  // A stray infinite pixel would spread over the whole picture in the bloom.
  gl_FragColor = vec4(min(c, vec3(60.0)), 1.0);
}`;

const FINISH = /* glsl */ `
varying vec2 vUv; uniform sampler2D tScene; uniform float uTime; uniform float uAspect;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  vec2 v = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.5), 1.0);
  c *= 1.0 - 0.34 * smoothstep(0.35, 0.95, length(v));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Film grain, strongest in the shadows; it also hides banding in dark gradients.
  float luma = dot(gl_FragColor.rgb, vec3(0.3, 0.6, 0.1));
  gl_FragColor.rgb += (hash(gl_FragCoord.xy + fract(uTime) * 511.0) - 0.5) * mix(0.030, 0.010, luma);
}`;

/**
 * The high preset's picture: the scene in HDR with 4x multisampling, then
 * ambient occlusion and depth haze, bloom, and the final film look.
 */
export class PostChain {
  /** daylight around the ranger, 0..1 */
  daylight = 1;
  /** brightness above which things glow; sunlit ground must stay below it */
  glare = 1.1;
  readonly bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.55, 1.15);
  private scene: THREE.WebGLRenderTarget;
  private hdr = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private shade = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private soft = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private uniforms = {
    tScene: { value: null as THREE.Texture | null },
    tShade: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uClip: { value: new THREE.Vector2() },
    uTan: { value: new THREE.Vector2() },
    uTexel: { value: new THREE.Vector2() },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uDay: { value: 1 },
    uGlare: { value: 1.1 },
  };
  private quad = new FullScreenQuad();
  private occlusion = this.pass(OCCLUSION);
  private blur = this.pass(BLUR);
  private combine = this.pass(COMBINE);
  private finish = this.pass(FINISH);

  constructor(private renderer: THREE.WebGLRenderer) {
    this.scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    this.bloom.renderToScreen = false;
  }

  private pass(fragmentShader: string): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false });
  }

  /** Size in real pixels. */
  setSize(w: number, h: number): void {
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    this.scene.setSize(w, h);
    this.hdr.setSize(w, h);
    this.shade.setSize(hw, hh);
    this.soft.setSize(hw, hh);
    this.bloom.setSize(w, h);
    this.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.uniforms.uAspect.value = w / h;
  }

  /** Give back the memory of the big buffers while the low preset is in use. */
  release(): void {
    for (const rt of [this.scene, this.hdr, this.shade, this.soft]) rt.dispose();
    this.bloom.setSize(2, 2);
  }

  private draw(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(to);
    this.quad.render(this.renderer);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number): void {
    const u = this.uniforms;
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);

    u.uDay.value = this.daylight;
    u.uGlare.value = this.bloom.threshold = this.glare;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    u.uClip.value.set(camera.near, camera.far);
    u.uTan.value.set(tan * camera.aspect, tan);
    u.tDepth.value = this.scene.depthTexture;
    this.draw(this.occlusion, this.shade);
    u.tShade.value = this.shade.texture;
    this.draw(this.blur, this.soft);
    u.tShade.value = this.soft.texture;
    u.tScene.value = this.scene.texture;
    this.draw(this.combine, this.hdr);
    // Reads the picture and adds the glow back into it.
    this.bloom.render(r, this.shade, this.hdr, 0, false);
    u.tScene.value = this.hdr.texture;
    u.uTime.value = time;
    this.draw(this.finish, null);
  }
}
