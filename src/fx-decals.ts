import * as THREE from 'three';
import { R } from './config';
import { daylight } from './daylight';
import { DECAL_GRID, SPLAT, bloodTone, cellUv, decalAtlas, type SplatKind } from './fx-textures';
import { anyTangent, rotateTangent, surfaceNormal, surfaceRadius, toTangent } from './sphere';

export type { SplatKind } from './fx-textures';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();

const CELLS = 4;
const VERTS = (CELLS + 1) ** 2;
const LIFT = 0.05;

/** Patch a lit material so it reads the splat atlas: wet fluid that slowly dries, or soot with dying embers. */
function splatShader(mat: THREE.Material, uniforms: Record<string, THREE.IUniform>): void {
  const glossy = mat instanceof THREE.MeshStandardMaterial;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSplat; varying vec2 vSplat; varying vec2 vAt;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSplat = aSplat; vAt = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uSplats; uniform float uTime; uniform float uLit; varying vec2 vSplat; varying vec2 vAt;')
      .replace(
        '#include <color_fragment>',
        `vec4 splat = texture2D(uSplats, vAt);
        float soot = vSplat.y;
        float age = max(0.0, uTime - vSplat.x);
        float wet = mix(0.35, 1.0, exp(-age / 45.0));
        // Thick fluid swallows light, a thin film shows its hue.
        vec3 fluid = vColor.rgb * mix(1.35, 0.42, splat.b) * mix(0.6, 1.0, wet);
        diffuseColor.rgb = mix(fluid, vec3(0.011, 0.0095, 0.009), soot);
        diffuseColor.a = splat.a * mix(mix(0.8, 0.97, splat.b), 0.8, soot);
        if (diffuseColor.a < 0.01) discard;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(0.78, 0.2, wet), 0.96, soot);')
      .replace(
        '#include <normal_fragment_maps>',
        `{
          // Tangent frame from screen derivatives, as for an ordinary normal map.
          vec3 e1 = dFdx(-vViewPosition), e2 = dFdy(-vViewPosition);
          vec2 d1 = dFdx(vAt), d2 = dFdy(vAt);
          vec3 p1 = cross(normal, e1), p2 = cross(e2, normal);
          vec3 T = p2 * d1.x + p1 * d2.x, B = p2 * d1.y + p1 * d2.y;
          float len = max(dot(T, T), dot(B, B));
          vec2 slope = splat.xy * 2.0 - 1.0;
          if (len > 0.0) normal = normalize(normal + (T * slope.x + B * slope.y) * inversesqrt(len) * ${glossy ? '1.1' : '0.8'} * mix(0.6, 1.0, wet));
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `// By day alien fluid keeps a trace of light, so its colour shows; embers in soot glow for a few seconds.
        totalEmissiveRadiance += (1.0 - soot) * vColor.rgb * mix(0.1, 0.03, splat.b) * mix(0.5, 1.0, wet) * mix(0.12, 1.5, uLit);
        float ember = soot * splat.b * splat.a * max(0.0, 1.0 - age / 7.0);
        totalEmissiveRadiance += vec3(3.4, 0.75, 0.08) * ember * ember * (0.75 + 0.25 * sin(uTime * 9.0 + vAt.x * 90.0));`,
      );
  };
  mat.customProgramCacheKey = () => (glossy ? 'splat-pbr' : 'splat-lambert');
}

/**
 * Ring buffer of blood and scorch splats. Each splat is a small patch of grid whose
 * vertices are laid on the terrain one by one, so it drapes over hills and rims.
 */
export class Decals {
  readonly mesh: THREE.Mesh;
  /** splats currently on the ground */
  count = 0;
  /** clock against which splats dry, in seconds of play; advanced by `tick` */
  private time: THREE.IUniform<number> = { value: 0 };
  private atlas: THREE.IUniform<THREE.Texture | null> = { value: null };
  private next = 0;
  private fwd = new THREE.Vector3();
  private side = new THREE.Vector3();
  private attrs: Record<'position' | 'normal' | 'color' | 'uv' | 'aSplat', THREE.BufferAttribute>;
  private glossy: THREE.Material;
  private matte: THREE.Material;

  constructor(readonly max: number) {
    const V = VERTS, C = CELLS, S = C + 1;
    const index = new Uint32Array(max * C * C * 6);
    let k = 0;
    for (let d = 0; d < max; d++) {
      for (let y = 0; y < C; y++) {
        for (let x = 0; x < C; x++) {
          const a = d * V + y * S + x;
          index[k++] = a; index[k++] = a + S; index[k++] = a + 1;
          index[k++] = a + 1; index[k++] = a + S; index[k++] = a + S + 1;
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    const attr = (n: number) => new THREE.BufferAttribute(new Float32Array(max * V * n), n).setUsage(THREE.DynamicDrawUsage);
    this.attrs = { position: attr(3), normal: attr(3), color: attr(3), uv: attr(2), aSplat: attr(2) };
    for (const [name, a] of Object.entries(this.attrs)) geo.setAttribute(name, a);
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.setDrawRange(0, 0);
    const common = { vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    this.glossy = new THREE.MeshStandardMaterial({ ...common, metalness: 0 });
    this.matte = new THREE.MeshLambertMaterial(common);
    for (const m of [this.glossy, this.matte]) splatShader(m, { uSplats: this.atlas, uTime: this.time, uLit: daylight.uniforms.rim });
    this.mesh = new THREE.Mesh(geo, this.glossy);
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    // Below everything else that is transparent, or splats would paint over pickup labels and beams.
    this.mesh.renderOrder = -1;
  }

  /** Low quality: smaller atlas and per-pixel diffuse light only. Must run once before the first draw. */
  setQuality(low: boolean): void {
    this.atlas.value = decalAtlas(low);
    this.mesh.material = low ? this.matte : this.glossy;
  }

  /** Let the splats dry and the embers die. */
  tick(dt: number): void {
    this.time.value += dt;
  }

  /**
   * `size` is half the splat's width in metres. Without `kind`, near-black means soot
   * and anything else a pool. `dir` is a tangent along which spatter was thrown.
   */
  add(n: THREE.Vector3, size: number, color: number, dim = 1, kind?: SplatKind, dir?: THREE.Vector3): void {
    if (dir) toTangent(this.fwd.copy(dir), n);
    else {
      anyTangent(n, this.fwd);
      rotateTangent(this.fwd, n, Math.random() * Math.PI * 2);
    }
    this.side.crossVectors(n, this.fwd);
    const d = this.next;
    this.next = (d + 1) % this.max;
    this.count = Math.min(this.max, this.count + 1);
    _c.set(color);
    const what = kind ?? (Math.max(_c.r, _c.g, _c.b) < 0.02 ? 'soot' : 'pool');
    bloodTone(_c).multiplyScalar(dim * 0.95);
    const [u0, v0] = cellUv(SPLAT[what] + Math.floor(Math.random() * 4), DECAL_GRID);
    const mirror = Math.random() < 0.5;
    const { position, normal, color: col, uv, aSplat } = this.attrs;
    const S = CELLS + 1;
    const first = d * VERTS;
    for (let v = 0; v < VERTS; v++) {
      const x = (v % S) / CELLS, y = Math.floor(v / S) / CELLS;
      _v.copy(n).addScaledVector(this.side, ((x * 2 - 1) * size) / R).addScaledVector(this.fwd, ((y * 2 - 1) * size) / R).normalize();
      surfaceNormal(_v, _n);
      _v.multiplyScalar(surfaceRadius(_v) + LIFT);
      const i = first + v;
      position.setXYZ(i, _v.x, _v.y, _v.z);
      normal.setXYZ(i, _n.x, _n.y, _n.z);
      col.setXYZ(i, _c.r, _c.g, _c.b);
      uv.setXY(i, u0 + (mirror ? 1 - x : x) / DECAL_GRID, v0 + y / DECAL_GRID);
      aSplat.setXY(i, this.time.value, what === 'soot' ? 1 : 0);
    }
    for (const a of Object.values(this.attrs)) {
      a.addUpdateRange(first * a.itemSize, VERTS * a.itemSize);
      a.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, this.count * CELLS * CELLS * 6);
  }

  clear(): void {
    this.next = 0;
    this.count = 0;
    this.time.value = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }
}
