import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { R } from './config';
import { Decals, FlashLights, Gibs, Particles, Rings } from './fx';
import { buildRanger, type RangerModel } from './models';
import { buildWorld, type Boulder } from './world';

export type Quality = 'high' | 'low';

const _m = new THREE.Matrix4();
const _r = new THREE.Vector3();
const _b = new THREE.Vector3();

/**
 * Everything that is drawn but has no rules of its own: renderer, camera,
 * lights, the ranger model and the effect pools. The ranger, camera and
 * flashlight are static in the scene; `world` turns underneath them.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly world = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 900);
  readonly ranger: RangerModel;
  readonly boulders: Boulder[];
  readonly particles = new Particles(6000);
  readonly decals = new Decals(700);
  readonly gibs = new Gibs(500);
  readonly rings: Rings;
  readonly flashes: FlashLights;
  readonly laser: THREE.Line;
  quality: Quality = 'high';
  /** particle count multiplier */
  fx = 1;
  /** camera pitch parameter, 0 = low and looking ahead, 1 = high and looking down */
  pitch = 0.5;
  trauma = 0;
  muzzleHeat = 0;

  private composer: EffectComposer;
  private flashlight: THREE.SpotLight;
  private muzzleLight: THREE.PointLight;
  private time = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x020308);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;

    const { scene, world } = this;
    scene.add(world);
    world.position.set(0, -R, 0);
    this.boulders = buildWorld(world);
    world.add(this.decals.mesh, this.gibs.mesh, this.particles.points);
    this.rings = new Rings(world, 16);
    this.flashes = new FlashLights(world, 4);

    scene.add(new THREE.HemisphereLight(0x8296c8, 0x2a2024, 0.7));

    this.flashlight = new THREE.SpotLight(0xfff0d8, 62, 34, 0.6, 0.7, 1.1);
    this.flashlight.position.set(0.25, 3, -0.6);
    this.flashlight.target.position.set(0, -2.2, -8);
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.camera.near = 0.4;
    this.flashlight.shadow.bias = -0.002;
    this.flashlight.shadow.normalBias = 0.04;
    scene.add(this.flashlight, this.flashlight.target);

    const halo = new THREE.PointLight(0xa8c4ff, 22, 13, 1.7);
    halo.position.set(0.8, 3.4, 1.8);
    this.muzzleLight = new THREE.PointLight(0xffffff, 0, 12, 1.6);
    this.muzzleLight.position.set(0.3, 1.5, -1.9);
    scene.add(halo, this.muzzleLight);

    this.ranger = buildRanger();
    scene.add(this.ranger.root);

    // The sight follows the ground's curve, because bolts do.
    const N = 40;
    const lp = new Float32Array(N * 3);
    const lc = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = 0.12 + (i / (N - 1)) * 0.85;
      lp[i * 3 + 1] = (R + 1.05) * Math.cos(a) - R;
      lp[i * 3 + 2] = -(R + 1.05) * Math.sin(a);
      const k = 0.5 * (1 - i / (N - 1));
      lc[i * 3] = k;
      lc[i * 3 + 1] = k * 0.12;
      lc[i * 3 + 2] = k * 0.1;
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(lc, 3));
    this.laser = new THREE.Line(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    scene.add(this.laser);

    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.45, 1));
    this.composer.addPass(new OutputPass());

    addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.fx = q === 'high' ? 1 : 0.5;
    this.flashlight.castShadow = q === 'high';
    this.flashes.lights.forEach((l, i) => (l.visible = q === 'high' || i < 2));
    this.resize();
  }

  resize(): void {
    const w = Math.max(1, innerWidth);
    const h = Math.max(1, innerHeight);
    const ratio = Math.min(devicePixelRatio || 1, this.quality === 'high' ? 2 : 1.5);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = this.camera.aspect < 1 ? 75 : 60;
    this.camera.updateProjectionMatrix();
    this.particles.setScale(h * ratio, this.camera.fov);
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  muzzleFlash(color: readonly [number, number, number]): void {
    this.muzzleHeat = 1;
    this.muzzleLight.color.setRGB(color[0] / 2.4, color[1] / 2.4, color[2] / 2.4);
    (this.ranger.muzzle.material as THREE.MeshBasicMaterial).color.setRGB(color[0], color[1], color[2]);
  }

  /** Orient the rock so that `p` is under the ranger's feet and `f` points away from the camera. */
  orient(p: THREE.Vector3, f: THREE.Vector3): void {
    _r.crossVectors(f, p);
    _m.makeBasis(_r, p, _b.copy(f).negate());
    this.world.quaternion.setFromRotationMatrix(_m).invert();
  }

  /** Advance effects by simulation time. */
  updateFx(dt: number): void {
    this.particles.update(dt);
    this.gibs.update(dt);
    this.rings.update(dt);
    this.flashes.update(dt);
    this.muzzleHeat = Math.max(0, this.muzzleHeat - dt * 14);
    this.muzzleLight.intensity = this.muzzleHeat * 30;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.time += dt;
  }

  clearFx(): void {
    this.particles.clear();
    this.decals.clear();
    this.gibs.clear();
    this.rings.clear();
    this.trauma = 0;
  }

  render(): void {
    const k = this.pitch;
    const cam = this.camera;
    const s = this.trauma * this.trauma;
    const t = this.time;
    cam.position.set(
      s * 0.4 * Math.sin(t * 61),
      5.5 + 8 * k + s * 0.35 * Math.sin(t * 73 + 1),
      8.5 - 3 * k,
    );
    cam.lookAt(0, 0.8, -5 + 2 * k);
    cam.rotateZ(s * 0.05 * Math.sin(t * 53 + 2));
    if (this.quality === 'high') this.composer.render();
    else this.renderer.render(this.scene, cam);
  }
}
