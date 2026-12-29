import * as THREE from 'three';
import { R } from './config';
import { daylight } from './daylight';
import { Decals, FlashLights, Gibs, Particles, Rings } from './fx';
import { buildRanger, type RangerModel } from './models';
import { PostChain } from './render-post';
import { surfaceRadius } from './sphere';
import { Environment, type Boulder } from './world';
import { torchTexture } from './world-textures';

export type Quality = 'high' | 'low';

const _m = new THREE.Matrix4();
const _r = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();

const _q = new THREE.Quaternion();
const DAY_SKY = new THREE.Color(0xa9b4c8);
const DUSK_SKY = new THREE.Color(0x4a62a8);

const LASER_POINTS = 40;
const LASER_REACH = 13;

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
  readonly env: Environment;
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

  private post: PostChain;
  private beam: THREE.Mesh;
  private flashlight: THREE.SpotLight;
  private bounce: THREE.HemisphereLight;
  private halo: THREE.PointLight;
  private muzzleLight: THREE.PointLight;
  private laserPos: THREE.BufferAttribute;
  private time = 0;
  /** smoothed terrain heights around the ranger, relative to the ground underfoot */
  private ahead = 0;
  private behind = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x020308);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const { scene, world } = this;
    scene.add(world);
    this.env = new Environment(world);
    this.boulders = this.env.boulders;
    world.add(this.decals.mesh, this.gibs.mesh, this.particles.points);
    this.rings = new Rings(world, 16);
    this.flashes = new FlashLights(world, 3);

    // The strengths of these follow the time of day; see applyDaylight().
    // Most ambient light comes from the environment map; this adds what the ground throws back up.
    this.bounce = new THREE.HemisphereLight(DAY_SKY, 0x8a6f5c, 0);
    scene.add(this.bounce);

    this.flashlight = new THREE.SpotLight(0xfff1dc, 0, 38, 0.66, 0.5, 1.15);
    this.flashlight.position.set(0.25, 3, -0.6);
    this.flashlight.target.position.set(0, -2.2, -8);
    this.flashlight.map = torchTexture();
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.camera.near = 0.4;
    this.flashlight.shadow.bias = -0.002;
    this.flashlight.shadow.normalBias = 0.04;
    this.flashlight.shadow.radius = 2.5;
    this.beam = torchBeam();
    scene.add(this.flashlight, this.flashlight.target, this.beam);

    this.halo = new THREE.PointLight(0xb8ccff, 0, 13, 1.7);
    this.halo.position.set(0.8, 3.4, 1.8);
    this.muzzleLight = new THREE.PointLight(0xffffff, 0, 12, 1.6);
    this.muzzleLight.position.set(0.3, 1.5, -1.9);
    scene.add(this.halo, this.muzzleLight);

    this.ranger = buildRanger();
    scene.add(this.ranger.root);

    // The sight follows the ground's curve, because bolts do.
    const N = LASER_POINTS;
    const lc = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const k = 0.5 * (1 - i / (N - 1));
      lc[i * 3] = k;
      lc[i * 3 + 1] = k * 0.12;
      lc[i * 3 + 2] = k * 0.1;
    }
    const lg = new THREE.BufferGeometry();
    this.laserPos = new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
    lg.setAttribute('position', this.laserPos);
    lg.setAttribute('color', new THREE.BufferAttribute(lc, 3));
    this.laser = new THREE.Line(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.laser.frustumCulled = false;
    scene.add(this.laser);

    this.post = new PostChain(this.renderer);
    // Generated textures live only on the GPU, so a lost context takes them with it.
    canvas.addEventListener('webglcontextrestored', () => this.paint());

    addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.fx = q === 'high' ? 1 : 0.5;
    this.flashlight.castShadow = q === 'high';
    this.flashes.lights.forEach((l, i) => (l.visible = q === 'high' || i < 1));
    this.env.setQuality(q === 'high', this.renderer);
    this.scene.environment = this.env.textures.env!.texture;
    if (q === 'low') this.post.release();
    this.resize();
  }

  private paint(): void {
    this.env.repaint(this.renderer);
    this.scene.environment = this.env.textures.env!.texture;
  }

  resize(): void {
    const w = Math.max(1, innerWidth);
    const h = Math.max(1, innerHeight);
    // Dense displays are capped by total pixels: above that, nobody sees the difference but the GPU feels it.
    const cap = this.quality === 'high' ? Math.min(2, Math.max(1, Math.sqrt(4.5e6 / (w * h)))) : 1.5;
    const ratio = Math.min(devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    if (this.quality === 'high') this.post.setSize(Math.floor(w * ratio), Math.floor(h * ratio));
    this.camera.aspect = w / h;
    this.camera.fov = this.camera.aspect < 1 ? 75 : 60;
    this.camera.updateProjectionMatrix();
    this.particles.setScale(h * ratio, this.camera.fov);
    this.env.setPointScale((h * ratio * 0.5) / Math.tan((this.camera.fov * Math.PI) / 360));
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  muzzleFlash(color: readonly [number, number, number]): void {
    this.muzzleHeat = 1;
    this.muzzleLight.color.setRGB(color[0] / 2.4, color[1] / 2.4, color[2] / 2.4);
    (this.ranger.muzzle.material as THREE.MeshBasicMaterial).color.setRGB(color[0], color[1], color[2]);
  }

  /** Orient the rock so that the ground at `p` is under the ranger's feet and `f` points away from the camera. */
  orient(p: THREE.Vector3, f: THREE.Vector3, dt: number): void {
    _r.crossVectors(f, p);
    _m.makeBasis(_r, p, _b.copy(f).negate());
    this.world.quaternion.setFromRotationMatrix(_m).invert();
    const ground = surfaceRadius(p);
    this.world.position.y = -ground;

    // Terrain near the ranger steers the flashlight and camera; smoothed, so bumps do not jerk the view.
    const rise = (dist: number) => surfaceRadius(_n.copy(p).addScaledVector(f, Math.tan(dist / R))) - ground;
    const k = Math.min(1, dt * 5);
    this.ahead += ((rise(5) + rise(8)) / 2 - this.ahead) * k;
    this.behind += (Math.max(rise(-3), rise(-6), 0) - this.behind) * k;
    this.flashlight.target.position.y = -1.7 + this.ahead * 0.9;
    this.beam.rotation.x = Math.atan2(this.flashlight.target.position.y + 0.2 - this.beam.position.y, 9);

    for (let i = 0; i < LASER_POINTS; i++) {
      const a = (1.5 + (i / (LASER_POINTS - 1)) * LASER_REACH) / R;
      _n.copy(p).multiplyScalar(Math.cos(a)).addScaledVector(f, Math.sin(a));
      const r = surfaceRadius(_n) + 1.05;
      this.laserPos.setXYZ(i, 0, r * Math.cos(a) - ground, -r * Math.sin(a));
    }
    this.laserPos.needsUpdate = true;
  }

  /** Advance effects by simulation time. */
  updateFx(dt: number, p: THREE.Vector3): void {
    daylight.advance(dt, p);
    this.env.update(p, dt);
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

  /** Set every light, the exposure and the sky's position for the current hour. */
  private applyDaylight(): void {
    const { level, day, turn } = daylight;
    this.renderer.toneMappingExposure = level.exposure;
    this.scene.environmentIntensity = level.ambient;
    // Reflections turn with the sky.
    this.scene.environmentRotation.setFromQuaternion(_q.multiplyQuaternions(this.world.quaternion, turn));
    this.bounce.intensity = level.bounce;
    this.bounce.color.lerpColors(DUSK_SKY, DAY_SKY, day);
    this.halo.intensity = level.halo;
    this.halo.distance = level.haloReach;
    this.flashlight.intensity = level.torch;
    this.post.glare = level.bloom;
    this.post.daylight = day;
    this.env.applyDaylight();
  }

  render(): void {
    this.applyDaylight();
    const k = this.pitch;
    const cam = this.camera;
    const s = this.trauma * this.trauma;
    const t = this.time;
    cam.position.set(
      s * 0.4 * Math.sin(t * 61),
      5.5 + 8 * k + this.behind * 0.8 + s * 0.35 * Math.sin(t * 73 + 1),
      8.5 - 3 * k,
    );
    cam.lookAt(0, 0.8 + this.ahead * 0.35 + this.behind * 0.3, -5 + 2 * k);
    cam.rotateZ(s * 0.05 * Math.sin(t * 53 + 2));
    this.beam.visible = this.ranger.root.visible;
    this.env.beforeRender();
    if (this.quality === 'high') this.post.render(this.scene, cam, performance.now() / 1000);
    else this.renderer.render(this.scene, cam);
    this.env.afterRender();
  }
}

/** Dust lit up in the flashlight's beam: a cone from the gun's lens, soft at its edges and fading with distance. */
function torchBeam(): THREE.Mesh {
  const LONG = 7.5;
  // Points along -Z from the origin.
  const geo = new THREE.CylinderGeometry(0.06, 1.5, LONG, 32, 1, true).translate(0, -LONG / 2, 0).rotateX(Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uBeam: daylight.uniforms.beam },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vP; varying float vFar;
      void main() {
        vFar = -position.z / ${LONG.toFixed(1)};
        vN = normalMatrix * normal;
        vP = (modelViewMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * vec4(vP, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uBeam; varying vec3 vN; varying vec3 vP; varying float vFar;
      void main() {
        // The line of sight crosses the most lit dust in the middle of the cone.
        float across = abs(dot(normalize(vN), normalize(vP)));
        float a = across * across * across * pow(1.0 - vFar, 1.8) * smoothstep(0.0, 0.05, vFar) * 0.085;
        gl_FragColor = vec4(vec3(1.0, 0.94, 0.84) * a * uBeam, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const beam = new THREE.Mesh(geo, mat);
  beam.position.set(0.18, 1.15, -1.35);
  return beam;
}
