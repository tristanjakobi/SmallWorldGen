/**
 * WebGPU planet renderer.
 *
 * Three.js' WebGPURenderer is used for every stage; if WebGPU is unavailable it
 * automatically falls back to its own WebGL 2 backend. The renderer only consumes
 * view objects produced by the simulation worker — it never imports simulation logic.
 */
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { abs, color, dot, float, mix, normalView, positionViewDirection, pow } from 'three/tsl';
import type { Topology } from '../sim/core/topology';
import { makeRng } from '../sim/core/rng';
import { BIOME, isLandBiome } from '../sim/data/biomes';
import { clamp, clamp01 } from '../sim/stages/shared/math';
import type { ClimateView, CivilizationView, EcologyView, TectonicsView, ViewMap } from '../sim/protocol';
import type { SettlementKind } from '../sim/stages/civilization';
import {
  ACCESS_STOPS, BIOME_CIV_LINEAR, BIOME_LINEAR, DEEP_OCEAN_LIN, FAUNA_STOPS, FLORA_STOPS,
  GRAIN_STOPS, PERIL_STOPS, PLATE_SRGB, RAIN_STOPS, TECT_RELIEF, TEMP_STOPS, WEALTH_STOPS,
  mix as mixColor, rampLinear, scale as scaleColor, toLinear, type RGB,
} from './palettes';

const HEIGHT_UNIT = 0.05;
const HOME_DIR = new THREE.Vector3(0.42, 0.34, 1).normalize();
const LABEL_KINDS_BY_LAYER: Record<string, SettlementKind[]> = {
  settlements: ['capital', 'town', 'castle'],
  provisions: ['capital', 'town'],
  travel: ['capital', 'town'],
  realms: ['capital', 'castle'],
};
const MARKER_KINDS_BY_LAYER: Record<string, SettlementKind[]> = {
  settlements: ['village', 'town', 'capital', 'castle'],
  provisions: ['town', 'capital', 'castle'],
  travel: ['village', 'town', 'capital'],
  realms: ['town', 'capital', 'castle'],
};

interface RenderViews {
  tectonics?: TectonicsView;
  climate?: ClimateView;
  ecology?: EcologyView;
  civilization?: CivilizationView;
}

function toRenderViews(views: ViewMap): RenderViews {
  return {
    tectonics: views[1] as TectonicsView | undefined,
    climate: views[2] as ClimateView | undefined,
    ecology: views[3] as EcologyView | undefined,
    civilization: views[4] as CivilizationView | undefined,
  };
}

interface Surface {
  stage: number;
  heightRel: Float32Array;
  marine: Uint8Array;
  lake: Uint8Array;
}

interface TileBuffers {
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  colors: Float32Array;
  starts: Uint32Array;
}

interface LabelItem {
  el: HTMLDivElement;
  cell: number;
  kind: 'capital' | 'town' | 'castle' | 'conflict';
  priority: number;
  halfWidth: number;
  height: number;
  lift: number;
}

interface TweenState {
  fromDir: THREE.Vector3;
  toDir: THREE.Vector3;
  fromRadius: number;
  toRadius: number;
  t: number;
  duration: number;
  quat: THREE.Quaternion;
}

class RibbonBuilder {
  positions: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  vertexColors = false;

  /**
   * Add a curved ribbon between two unit directions at given radii.
   * Colors are linear RGB triples; pass them only when building a vertex-coloured mesh.
   */
  addEdge(
    ax: number, ay: number, az: number, ar: number,
    bx: number, by: number, bz: number, br: number,
    width: number, segments: number,
    ca?: RGB, cb?: RGB,
  ): void {
    const pointCount = segments + 1;
    const ptsX = new Float32Array(pointCount), ptsY = new Float32Array(pointCount), ptsZ = new Float32Array(pointCount);
    const dirX = new Float32Array(pointCount), dirY = new Float32Array(pointCount), dirZ = new Float32Array(pointCount);
    let dots = ax * bx + ay * by + az * bz;
    // Slerp for wide arcs, normalized lerp for short ones. Both avoid the chord dipping into the planet.
    const omega = Math.acos(clamp(dots, -1, 1));
    const sinOmega = Math.sin(omega);
    for (let s = 0; s < pointCount; s++) {
      const t = s / segments;
      let dx: number, dy: number, dz: number;
      if (omega > 1e-3 && sinOmega > 1e-5) {
        const wa = Math.sin((1 - t) * omega) / sinOmega;
        const wb = Math.sin(t * omega) / sinOmega;
        dx = ax * wa + bx * wb; dy = ay * wa + by * wb; dz = az * wa + bz * wb;
      } else {
        dx = ax * (1 - t) + bx * t; dy = ay * (1 - t) + by * t; dz = az * (1 - t) + bz * t;
      }
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;
      const r = ar + (br - ar) * t;
      dirX[s] = dx; dirY[s] = dy; dirZ[s] = dz;
      ptsX[s] = dx * r; ptsY[s] = dy * r; ptsZ[s] = dz * r;
    }
    const base = this.positions.length / 3;
    for (let s = 0; s < pointCount; s++) {
      const s0 = Math.max(0, s - 1), s1 = Math.min(pointCount - 1, s + 1);
      let tx = ptsX[s1] - ptsX[s0], ty = ptsY[s1] - ptsY[s0], tz = ptsZ[s1] - ptsZ[s0];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      const nx = dirX[s], ny = dirY[s], nz = dirZ[s];
      // side = cross(normal, tangent), normalised and scaled to half-width.
      let sx = ny * tz - nz * ty, sy = nz * tx - nx * tz, sz = nx * ty - ny * tx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      const k = width / sl;
      sx *= k; sy *= k; sz *= k;
      this.positions.push(ptsX[s] + sx, ptsY[s] + sy, ptsZ[s] + sz, ptsX[s] - sx, ptsY[s] - sy, ptsZ[s] - sz);
      if (this.vertexColors) {
        const t = s / segments;
        const c = ca && cb ? mixColor(ca, cb, t) : (ca ?? [1, 1, 1]);
        this.colors.push(c[0], c[1], c[2], c[0], c[1], c[2]);
      }
    }
    for (let s = 0; s < segments; s++) {
      const i0 = base + s * 2;
      this.indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
    }
    void dots;
  }

  build(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    if (this.vertexColors) geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setIndex(this.indices);
    return geo;
  }
}

export class PlanetRenderer {
  private readonly host: HTMLElement;
  private readonly labelHost: HTMLElement;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 0.05, 200);
  private renderer: THREE.WebGPURenderer | null = null;
  private controls: OrbitControls | null = null;
  private backendName: 'WebGPU' | 'WebGL 2' = 'WebGL 2';

  private topology: Topology | null = null;
  private views: RenderViews = {};
  private stage = 0;
  private layer = '';
  private relief = 1;
  private planetName = '';

  private tileMesh: THREE.Mesh | null = null;
  private tileBuffers: TileBuffers | null = null;
  private readonly tileMaterial: THREE.MeshStandardMaterial;
  private readonly groutMesh: THREE.Mesh;
  private surface: Surface | null = null;
  private cornerH = new Float32Array(0);
  private cornerSum = new Float32Array(0);
  private cornerWater = new Uint8Array(0);
  private cellRel = new Float32Array(0);

  private readonly ribbonGroup = new THREE.Group();
  private readonly riverMat: THREE.MeshBasicMaterial;
  private readonly roadMat: THREE.MeshBasicMaterial;
  private readonly seaMat: THREE.MeshBasicMaterial;
  private readonly plateBorderMat: THREE.MeshBasicMaterial;
  private readonly plateVertMat: THREE.MeshBasicMaterial;
  private readonly realmBorderMat: THREE.MeshBasicMaterial;

  private readonly armillary = new THREE.Group();
  private readonly ringSpin = new THREE.Group();
  private readonly atmoMat: THREE.MeshBasicNodeMaterial;

  private readonly markersGroup = new THREE.Group();
  private readonly labelLayer: HTMLDivElement;
  private labels: LabelItem[] = [];

  private selectedConflictId: number | null = null;
  private readonly selectedRing: THREE.Mesh;
  private readonly selectedRingMat: THREE.MeshBasicMaterial;

  // Reusable math objects for the frame loop.
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly q1 = new THREE.Quaternion();
  private readonly qIdentity = new THREE.Quaternion();
  private readonly m1 = new THREE.Matrix4();
  private readonly scale1 = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly forward = new THREE.Vector3(0, 0, 1);
  private readonly yAxis = new THREE.Vector3(0, 1, 0);

  private tween: TweenState | null = null;
  private resumeTimer: number | undefined;
  private prefersReducedMotion = false;
  private userZoomed = false;
  private homeDistance = 4.3;
  private lastFit = 0;
  private viewWidth = 1;
  private viewHeight = 1;
  private clockTime = 0;
  private lastFrameTime = 0;

  private readonly markerGeos = new Map<string, THREE.BufferGeometry>();
  private readonly markerMats = new Map<string, THREE.MeshBasicMaterial>();

  constructor(host: HTMLElement, labelHost: HTMLElement) {
    this.host = host;
    this.labelHost = labelHost;
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'globe-labels';
    this.labelHost.appendChild(this.labelLayer);
    this.prefersReducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // --- Materials -----------------------------------------------------------------
    this.tileMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.84, metalness: 0.03,
    });

    this.riverMat = new THREE.MeshBasicMaterial({
      color: 0x6fd7f0, transparent: true, opacity: 0.86, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    this.roadMat = new THREE.MeshBasicMaterial({
      color: 0xf0ba6b, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    this.seaMat = new THREE.MeshBasicMaterial({
      color: 0x79cee2, transparent: true, opacity: 0.58, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    this.plateBorderMat = new THREE.MeshBasicMaterial({
      color: 0xf4e7cc, transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    this.plateVertMat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    this.realmBorderMat = new THREE.MeshBasicMaterial({
      color: 0xf7ead0, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });

    // --- Scene basics ---------------------------------------------------------------
    this.camera.position.copy(HOME_DIR).multiplyScalar(4.3);

    const ambient = new THREE.AmbientLight(0xdde8e4, 1.35);
    this.scene.add(ambient);
    const key = new THREE.DirectionalLight(0xfff0d8, 2.85);
    key.position.set(-3.6, 3.4, 5.2);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6ba9c5, 1.0);
    rim.position.set(4.0, -2.5, -3.0);
    this.scene.add(rim);

    // Static-ish starfield shell. Stars are far outside the orbit camera's normal range.
    const starRng = makeRng(0x51a712);
    const starCount = 900;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = starRng() * 2 - 1, theta = starRng() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const r = 34 + starRng() * 34;
      starPositions[i * 3] = Math.cos(theta) * s * r;
      starPositions[i * 3 + 1] = u * r;
      starPositions[i * 3 + 2] = Math.sin(theta) * s * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
      color: 0xd3ded8, size: 0.32, sizeAttenuation: true, transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false,
    }));
    stars.frustumCulled = false;
    this.scene.add(stars);
    this.scene.add(this.ribbonGroup);
    this.scene.add(this.markersGroup);

    // Dark sphere under the tiles, visible through the mosaic seams.
    this.groutMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.994, 64, 48),
      new THREE.MeshBasicMaterial({ color: 0x071317, toneMapped: false }),
    );
    this.groutMesh.visible = false;
    this.scene.add(this.groutMesh);

    // --- Atmosphere (TSL fresnel glow on WebGPU, transpiled in the WebGL 2 fallback) --
    const fresnel = pow(float(1.0).sub(abs(dot(normalView, positionViewDirection))), float(2.7));
    this.atmoMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    });
    this.atmoMat.colorNode = mix(color(0x1c5a74), color(0x86e0e4), fresnel).mul(fresnel.mul(1.05));
    this.atmoMat.opacityNode = fresnel.mul(0.85);
    const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.17, 64, 48), this.atmoMat);
    this.scene.add(atmosphere);

    // --- Identity stage: an unformed armillary globe ----------------------------------
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(1.0, 64, 48),
      new THREE.MeshStandardMaterial({ color: 0x102221, roughness: 0.62, metalness: 0.28, emissive: 0x061211, emissiveIntensity: 0.9 }),
    );
    this.armillary.add(core);
    const wireGeo = new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(1.035, 1));
    const wire = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0xdcb77a, transparent: true, opacity: 0.42 }));
    this.armillary.add(wire);
    const innerWire = new THREE.LineSegments(
      new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(1.04, 2)),
      new THREE.LineBasicMaterial({ color: 0x6fc3bd, transparent: true, opacity: 0.14 }),
    );
    this.armillary.add(innerWire);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xdcb77a, transparent: true, opacity: 0.5, toneMapped: false });
    const ringDefs: Array<[number, number, number]> = [[Math.PI / 2, 0, 0.22], [0.35, 0.4, 0], [1.25, -0.5, -0.35]];
    for (const [rx, ry, rz] of ringDefs) {
      const torus = new THREE.Mesh(new THREE.TorusGeometry(1.14, 0.0032, 6, 180), ringMat);
      torus.rotation.set(rx, ry, rz);
      this.ringSpin.add(torus);
    }
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.002, 6, 180), ringMat);
    ring2.rotation.set(0.9, 0.25, 0.8);
    this.ringSpin.add(ring2);
    this.armillary.add(this.ringSpin);
    this.scene.add(this.armillary);

    // --- Selected-conflict halo ---------------------------------------------------------
    this.selectedRingMat = new THREE.MeshBasicMaterial({
      color: 0xff8763, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    this.selectedRing = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.0046, 8, 40), this.selectedRingMat);
    this.selectedRing.visible = false;
    this.selectedRing.renderOrder = 6;
    this.scene.add(this.selectedRing);

    // Marker geometries and materials (shared by all rebuilds).
    const cone = new THREE.ConeGeometry(0.0125, 0.052, 4, 1);
    cone.translate(0, 0.026, 0);
    const torus = new THREE.TorusGeometry(0.04, 0.0044, 6, 32);
    this.markerGeos.set('village', new THREE.SphereGeometry(0.0082, 10, 8));
    this.markerGeos.set('town', new THREE.OctahedronGeometry(0.0138, 0));
    this.markerGeos.set('capital', new THREE.OctahedronGeometry(0.0215, 0));
    this.markerGeos.set('castle', cone);
    this.markerGeos.set('conflict', new THREE.OctahedronGeometry(0.017, 0));
    this.markerGeos.set('ring', torus);
    this.markerMats.set('village', new THREE.MeshBasicMaterial({ color: 0xf3e4c4, toneMapped: false }));
    this.markerMats.set('town', new THREE.MeshBasicMaterial({ color: 0xffcf7a, toneMapped: false }));
    this.markerMats.set('capital', new THREE.MeshBasicMaterial({ color: 0xffe8ae, toneMapped: false }));
    this.markerMats.set('castle', new THREE.MeshBasicMaterial({ color: 0xff9c7d, toneMapped: false }));
    this.markerMats.set('conflict', new THREE.MeshBasicMaterial({ color: 0xff6b4a, toneMapped: false }));
    this.markerMats.set('ring', new THREE.MeshBasicMaterial({
      color: 0xff7b57, transparent: true, opacity: 0.86, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
  }

  async init(): Promise<'WebGPU' | 'WebGL 2'> {
    const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    await renderer.init();
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.domElement.className = 'globe-canvas';
    this.host.appendChild(renderer.domElement);
    const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean };
    this.backendName = backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';

    const controls = new OrbitControls(this.camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.enablePan = false;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.7;
    controls.minDistance = 2.25;
    controls.maxDistance = 7.5;
    controls.autoRotate = !this.prefersReducedMotion;
    controls.autoRotateSpeed = -0.3;
    controls.target.set(0, 0, 0);
    controls.addEventListener('start', () => {
      this.tween = null;
      this.pauseAuto(14000);
    });
    controls.addEventListener('end', () => this.pauseAuto(7000));
    renderer.domElement.addEventListener('wheel', () => { this.userZoomed = true; }, { passive: true });
    renderer.domElement.addEventListener('pointerdown', () => this.pauseAuto(14000));
    this.controls = controls;

    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => this.resize());
      ro.observe(this.host);
    }
    window.addEventListener('resize', () => this.resize());

    this.applyStageVisibility();
    await renderer.setAnimationLoop(this.tick);
    return this.backendName;
  }

  getBackend(): string {
    return this.backendName;
  }

  private pauseAuto(ms: number): void {
    if (!this.controls) return;
    this.controls.autoRotate = false;
    if (this.resumeTimer !== undefined) window.clearTimeout(this.resumeTimer);
    if (this.prefersReducedMotion) return;
    this.resumeTimer = window.setTimeout(() => {
      if (this.controls && !this.tween && !this.userInteracting) this.controls.autoRotate = true;
    }, ms);
  }

  private userInteracting = false;

  private resize(): void {
    const rect = this.host.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (w <= 1 || h <= 1) return;
    this.viewWidth = w; this.viewHeight = h;
    if (this.renderer) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h, false);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const aspect = w / h;
    const fit = aspect < 0.72 ? 6.2 : aspect < 0.95 ? 5.3 : aspect < 1.25 ? 4.65 : 4.25;
    this.homeDistance = fit;
    if (fit !== this.lastFit && !this.userZoomed) {
      this.camera.position.copy(HOME_DIR).multiplyScalar(fit);
      this.lastFit = fit;
    }
  }

  // ---------------------------------------------------------------------------------
  // Public controls
  // ---------------------------------------------------------------------------------

  setTopology(topo: Topology): void {
    if (this.topology && this.topology.count === topo.count && this.topology.subdivisions === topo.subdivisions) return;
    this.disposeTiles();
    this.topology = topo;
    this.cornerH = new Float32Array(topo.cornerCount);
    this.cornerSum = new Float32Array(topo.cornerCount);
    this.cornerWater = new Uint8Array(topo.cornerCount);
    this.cellRel = new Float32Array(topo.count);
    this.surface = null;
    this.buildTileGeometry(topo);
  }

  setData(views: ViewMap, planetName: string): void {
    this.views = toRenderViews(views);
    this.planetName = planetName;
    this.refreshCurrent();
  }

  setStage(stage: number, layer: string): void {
    if (stage === this.stage && layer === this.layer) return;
    this.stage = stage;
    this.layer = layer;
    if (stage === 0) { this.tween = null; this.refreshCurrent(); return; }
    this.refreshCurrent();
  }

  setRelief(value: number): void {
    const v = clamp(value, 0.4, 2.6);
    if (Math.abs(v - this.relief) < 1e-4) return;
    this.relief = v;
    this.refreshCurrent();
  }

  setSelectedConflict(id: number | null): void {
    if (id === this.selectedConflictId) return;
    this.selectedConflictId = id;
    if (this.stage === 4) {
      this.updateMarkers();
      this.rebuildLabels();
      this.updateSelectedRing();
    }
  }

  focusCell(cell: number | null): void {
    if (cell === null || !this.topology || cell < 0 || cell >= this.topology.count) return;
    const c = this.topology.centers;
    const toDir = new THREE.Vector3(c[cell * 3], c[cell * 3 + 1], c[cell * 3 + 2]);
    const fromDir = this.camera.position.clone().normalize();
    const fromRadius = this.camera.position.length();
    const toRadius = Math.max(2.75, Math.min(fromRadius, 3.35));
    const quat = new THREE.Quaternion().setFromUnitVectors(fromDir, toDir);
    this.tween = { fromDir, toDir, fromRadius, toRadius, t: 0, duration: 0.85, quat };
    if (this.controls) { this.controls.autoRotate = false; }
  }

  resetView(): void {
    const fromDir = this.camera.position.clone().normalize();
    const toDir = HOME_DIR.clone();
    const fromRadius = this.camera.position.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(fromDir, toDir);
    this.tween = { fromDir, toDir, fromRadius, toRadius: this.homeDistance, t: 0, duration: 0.8, quat };
    this.userZoomed = false;
    if (this.controls) this.controls.autoRotate = false;
    this.pauseAuto(4000);
  }

  // ---------------------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------------------

  private tick = (timeMs: number): void => {
    if (!this.renderer) return;
    const now = timeMs / 1000;
    const dt = Math.min(0.05, this.lastFrameTime ? now - this.lastFrameTime : 0.016);
    this.lastFrameTime = now;
    this.clockTime = now;

    if (this.tween) {
      const tw = this.tween;
      tw.t += dt / tw.duration;
      const x = clamp01(tw.t);
      const e = x * x * (3 - 2 * x);
      this.q1.slerpQuaternions(this.qIdentity, tw.quat, e);
      this.v1.copy(tw.fromDir).applyQuaternion(this.q1);
      this.v1.multiplyScalar(tw.fromRadius + (tw.toRadius - tw.fromRadius) * e);
      this.camera.position.copy(this.v1);
      if (tw.t >= 1) {
        this.tween = null;
        this.pauseAuto(5000);
      }
    }
    if (this.controls) this.controls.update();

    // Armillary stage always turns very slowly, even with autoRotate off.
    if (this.armillary.visible) {
      this.armillary.rotation.y = now * 0.055;
      this.ringSpin.rotation.y = now * 0.095;
      this.ringSpin.rotation.x = 0.18 * Math.sin(now * 0.08);
    }

    // Selected conflict halo breathes gently so the eye can find it.
    if (this.selectedRing.visible) {
      const p = 0.5 + 0.5 * Math.sin(now * 3.0);
      const s = 1 + 0.14 * p;
      this.selectedRing.scale.setScalar(s);
      this.selectedRingMat.opacity = 0.58 + 0.34 * p;
    }

    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
  };

  // ---------------------------------------------------------------------------------
  // Stage readiness and visibility
  // ---------------------------------------------------------------------------------

  private hasDataForStage(stage: number): boolean {
    if (!this.topology) return false;
    if (stage === 1) return !!this.views.tectonics && this.views.tectonics.elevation.length === this.topology.count;
    if (stage === 2) return !!this.views.climate && this.views.climate.elevRel.length === this.topology.count;
    if (stage === 3) return !!this.views.climate && !!this.views.ecology && this.views.climate.elevRel.length === this.topology.count;
    if (stage === 4) return !!this.views.climate && !!this.views.civilization && this.views.climate.elevRel.length === this.topology.count;
    return false;
  }

  private applyStageVisibility(): void {
    const unformed = this.stage === 0 || !this.hasDataForStage(this.stage) || !this.surface;
    this.armillary.visible = unformed;
    this.groutMesh.visible = !unformed;
    if (this.tileMesh) this.tileMesh.visible = !unformed;
    this.markersGroup.visible = !unformed;
    if (unformed) {
      this.ribbonGroup.visible = false;
      this.selectedRing.visible = false;
      this.clearLabels();
    } else {
      this.ribbonGroup.visible = true;
    }
  }

  private refreshCurrent(): void {
    if (this.stage === 0 || !this.hasDataForStage(this.stage)) {
      this.applyStageVisibility();
      return;
    }
    this.updateSurface();
    this.applyStageVisibility();
    if (!this.surface) return;
    this.updateDecor();
    this.updateMarkers();
    this.rebuildLabels();
    this.updateSelectedRing();
  }

  private disposeTiles(): void {
    if (this.tileMesh) {
      this.scene.remove(this.tileMesh);
      this.tileMesh.geometry.dispose();
      this.tileMesh = null;
    }
    this.tileBuffers = null;
    this.disposeRibbons();
    this.disposeMarkers();
  }

  private buildTileGeometry(topo: Topology): void {
    const n = topo.count;
    const starts = new Uint32Array(n + 1);
    let totalVerts = 0, totalTris = 0;
    for (let i = 0; i < n; i++) {
      const k = topo.cornerOffsets[i + 1] - topo.cornerOffsets[i];
      starts[i] = totalVerts;
      totalVerts += 1 + k;
      totalTris += k;
    }
    starts[n] = totalVerts;
    const positions = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    const indices = new Uint32Array(totalTris * 3);
    let w = 0;
    for (let i = 0; i < n; i++) {
      const base = starts[i];
      const k = topo.cornerOffsets[i + 1] - topo.cornerOffsets[i];
      for (let c = 0; c < k; c++) {
        indices[w++] = base;
        indices[w++] = base + 1 + c;
        indices[w++] = base + 1 + ((c + 1) % k);
      }
    }
    const geometry = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    const colAttr = new THREE.BufferAttribute(colors, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', posAttr);
    geometry.setAttribute('color', colAttr);
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.7);
    const mesh = new THREE.Mesh(geometry, this.tileMaterial);
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.scene.add(mesh);
    this.tileMesh = mesh;
    this.tileBuffers = { geometry, positions, colors, starts };
  }

  // ---------------------------------------------------------------------------------
  // Surface mesh + coloured layers
  // ---------------------------------------------------------------------------------

  private radiusForRel(rel: number): number {
    return 1 + Math.max(0, rel) * HEIGHT_UNIT * this.relief;
  }

  private tileScale(): number {
    const s = this.topology?.subdivisions ?? 5;
    return s >= 6 ? 0.952 : s === 5 ? 0.94 : 0.925;
  }

  private updateSurface(): void {
    if (!this.topology || !this.tileMesh || !this.tileBuffers) return;
    const topo = this.topology;
    const n = topo.count;
    const { positions, colors, starts, geometry } = this.tileBuffers;

    let heightRel: Float32Array;
    let marine: Uint8Array;
    let lake: Uint8Array;

    if (this.stage === 1 && this.views.tectonics) {
      heightRel = this.views.tectonics.elevation;
      marine = new Uint8Array(n);
      for (let i = 0; i < n; i++) marine[i] = heightRel[i] <= 0 ? 1 : 0;
      lake = new Uint8Array(n);
    } else if (this.stage >= 2 && this.views.climate) {
      const clim = this.views.climate;
      heightRel = clim.elevRel;
      marine = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const b = clim.biome[i];
        marine[i] = heightRel[i] <= 0 || b === BIOME.OCEAN || b === BIOME.SHELF || b === BIOME.SEA_ICE ? 1 : 0;
      }
      lake = clim.lake;
    } else {
      return;
    }

    const surface: Surface = { stage: this.stage, heightRel, marine, lake };
    this.surface = surface;
    const { cornerSum, cornerWater, cornerH, cellRel } = this;

    // Shared corner heights: average of the three cells around each dual corner.
    cornerSum.fill(0); cornerWater.fill(0);
    const centers = topo.centers, cornerOffsets = topo.cornerOffsets, cornerIds = topo.cornerIds, cornerDirs = topo.cornerDirs;
    for (let i = 0; i < n; i++) {
      const rel = marine[i] ? 0 : Math.max(0, heightRel[i]);
      cellRel[i] = rel;
      const cs = cornerOffsets[i], ce = cornerOffsets[i + 1];
      for (let p = cs; p < ce; p++) {
        const id = cornerIds[p];
        cornerSum[id] += rel;
        if (marine[i]) cornerWater[id] = 1;
      }
    }
    for (let id = 0; id < cornerH.length; id++) {
      cornerH[id] = cornerWater[id] ? 0 : Math.max(0, cornerSum[id] / 3);
    }

    const colorFn = this.colorFunctionFor(surface);
    const ts = this.tileScale();
    const jitterRng = (i: number): number => {
      const h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
      return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
    };

    for (let i = 0; i < n; i++) {
      const dirX = centers[i * 3], dirY = centers[i * 3 + 1], dirZ = centers[i * 3 + 2];
      const rc = this.radiusForRel(cellRel[i]);
      const cx = dirX * rc, cy = dirY * rc, cz = dirZ * rc;
      const base = starts[i];
      const cs = cornerOffsets[i], k = cornerOffsets[i + 1] - cs;
      let o = base * 3;
      positions[o] = cx; positions[o + 1] = cy; positions[o + 2] = cz;
      for (let c = 0; c < k; c++) {
        const id = cornerIds[cs + c];
        const cr = cornerDirs[id * 3], cgy = cornerDirs[id * 3 + 1], cbz = cornerDirs[id * 3 + 2];
        const rr = this.radiusForRel(cornerH[id]);
        positions[o + 3 + c * 3] = cx + (cr * rr - cx) * ts;
        positions[o + 4 + c * 3] = cy + (cgy * rr - cy) * ts;
        positions[o + 5 + c * 3] = cz + (cbz * rr - cz) * ts;
      }
      const baseCol = colorFn(i);
      const j = 0.94 + 0.1 * jitterRng(i);
      const r = clamp01(baseCol[0] * j), g = clamp01(baseCol[1] * j), b = clamp01(baseCol[2] * j);
      let co = base * 3;
      colors[co] = r; colors[co + 1] = g; colors[co + 2] = b;
      const er = r * 0.88, eg = g * 0.88, eb = b * 0.88;
      for (let c = 0; c < k; c++) {
        colors[co + 3 + c * 3] = er; colors[co + 4 + c * 3] = eg; colors[co + 5 + c * 3] = eb;
      }
    }

    const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.getAttribute('normal').needsUpdate = true;
  }

  private colorFunctionFor(surface: Surface): (i: number) => RGB {
    const { stage, layer } = this;
    const v = this.views;
    const marine = surface.marine, lakeMask = surface.lake;
    const lakeColor = toLinear([0.11, 0.3, 0.37]);
    const tectonic = v.tectonics, climate = v.climate, eco = v.ecology, civ = v.civilization;

    if (stage === 1 && tectonic) {
      if (layer === 'plates') {
        const cmap = PLATE_SRGB.map(toLinear);
        const plate = tectonic.plate;
        return (i) => cmap[plate[i] % cmap.length];
      }
      if (layer === 'crust') {
        const cont = toLinear([0.29, 0.48, 0.33]), ocean = toLinear([0.11, 0.33, 0.46]);
        return (i) => (tectonic.continental[i] ? cont : ocean);
      }
      if (layer === 'boundaries') {
        const baseLand = toLinear([0.23, 0.3, 0.28]), baseOcean = toLinear([0.08, 0.18, 0.23]);
        const hot = toLinear([0.98, 0.38, 0.24]), cold = toLinear([0.25, 0.76, 0.84]);
        const b = tectonic.boundary, elev = tectonic.elevation;
        return (i) => {
          const base = elev[i] > 0 ? baseLand : baseOcean;
          const act = b[i];
          if (act > 0.015) return mixColor(base, hot, clamp01(act / 0.35));
          if (act < -0.015) return mixColor(base, cold, clamp01(-act / 0.35));
          return base;
        };
      }
      const elev = tectonic.elevation;
      return (i) => {
        const h = elev[i];
        return h > 0 ? rampLinear(TECT_RELIEF.land, h) : rampLinear(TECT_RELIEF.ocean, h);
      };
    }

    if (stage === 2 && climate) {
      if (layer === 'temperature') {
        const temp = climate.temperature;
        return (i) => {
          const c = rampLinear(TEMP_STOPS, temp[i]);
          return marine[i] ? mixColor(c, DEEP_OCEAN_LIN, 0.28) : c;
        };
      }
      if (layer === 'rainfall') {
        const precip = climate.precipitation;
        return (i) => {
          if (marine[i]) return DEEP_OCEAN_LIN;
          if (lakeMask[i]) return lakeColor;
          return rampLinear(RAIN_STOPS, precip[i]);
        };
      }
      if (layer === 'rivers') {
        const biome = climate.biome;
        return (i) => marine[i] ? DEEP_OCEAN_LIN : scaleColor(BIOME_LINEAR[biome[i]] ?? BIOME_LINEAR[0], 0.86);
      }
      const biome = climate.biome;
      return (i) => BIOME_LINEAR[biome[i]] ?? BIOME_LINEAR[0];
    }

    if (stage === 3 && eco) {
      if (layer === 'flora') {
        const a = eco.flora;
        return (i) => marine[i] ? DEEP_OCEAN_LIN : lakeMask[i] ? lakeColor : rampLinear(FLORA_STOPS, clamp01(a[i]));
      }
      if (layer === 'fauna') {
        const a = eco.fauna, biome = climate?.biome;
        return (i) => {
          if (marine[i]) return biome && biome[i] === BIOME.SHELF ? rampLinear(FAUNA_STOPS, 0.22) : DEEP_OCEAN_LIN;
          if (lakeMask[i]) return lakeColor;
          return rampLinear(FAUNA_STOPS, clamp01(a[i] / 1.05));
        };
      }
      if (layer === 'peril') {
        const a = eco.peril;
        return (i) => marine[i] ? DEEP_OCEAN_LIN : lakeMask[i] ? lakeColor : rampLinear(PERIL_STOPS, clamp01(a[i]));
      }
      const a = eco.wealth;
      return (i) => marine[i] ? DEEP_OCEAN_LIN : lakeMask[i] ? lakeColor : rampLinear(WEALTH_STOPS, clamp01(a[i]));
    }

    if (stage === 4 && civ && climate) {
      const biome = climate.biome;
      if (layer === 'provisions') {
        const grain = civ.grain;
        return (i) => {
          if (marine[i]) return DEEP_OCEAN_LIN;
          if (lakeMask[i]) return lakeColor;
          return rampLinear(GRAIN_STOPS, clamp01(grain[i]));
        };
      }
      if (layer === 'travel') {
        const access = civ.access;
        return (i) => {
          if (marine[i] || lakeMask[i]) return DEEP_OCEAN_LIN;
          return rampLinear(ACCESS_STOPS, clamp(access[i], 0, 6.5));
        };
      }
      if (layer === 'realms') {
        const realmOf = civ.realmOf;
        const realmColors = civ.realms.map((r) => toLinear([r.color[0] / 255, r.color[1] / 255, r.color[2] / 255]));
        return (i) => {
          if (marine[i]) return DEEP_OCEAN_LIN;
          if (lakeMask[i]) return lakeColor;
          const r = realmOf[i];
          const baseBiome = BIOME_CIV_LINEAR[biome[i]] ?? BIOME_CIV_LINEAR[0];
          if (r < 0 || !realmColors[r]) return baseBiome;
          return mixColor(scaleColor(baseBiome, 0.7), realmColors[r], 0.7);
        };
      }
      // settlements: muted biome basemap
      return (i) => BIOME_CIV_LINEAR[biome[i]] ?? BIOME_CIV_LINEAR[0];
    }

    return () => DEEP_OCEAN_LIN;
  }

  // ---------------------------------------------------------------------------------
  // Ribbons: plate/realm borders, rivers, roads, sea lanes
  // ---------------------------------------------------------------------------------

  private disposeRibbons(): void {
    for (const child of this.ribbonGroup.children) {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
    }
    this.ribbonGroup.clear();
  }

  private addRibbonMesh(builder: RibbonBuilder, material: THREE.Material, renderOrder = 2): void {
    const geo = builder.build();
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    this.ribbonGroup.add(mesh);
  }

  private updateDecor(): void {
    this.disposeRibbons();
    if (!this.topology || !this.surface) return;
    const topo = this.topology;
    const stage = this.stage, layer = this.layer;
    const n = topo.count;
    const centers = topo.centers, cornerDirs = topo.cornerDirs, cornerOffsets = topo.cornerOffsets;
    const cornerIds = topo.cornerIds, cornerNeighbors = topo.cornerNeighbors;
    const cellRadius = (i: number): number => this.radiusForRel(this.cellRel[i]);
    const cornerRadius = (id: number): number => this.radiusForRel(this.cornerH[id]);

    // Plate boundaries (tectonics stage) -------------------------------------------------
    if (stage === 1 && this.views.tectonics && (layer === 'boundaries' || layer === 'crust' || layer === 'plates')) {
      const tect = this.views.tectonics;
      const plate = tect.plate;
      if (layer === 'plates') {
        const b = new RibbonBuilder();
        for (let i = 0; i < n; i++) {
          const cs = cornerOffsets[i], k = cornerOffsets[i + 1] - cs;
          for (let c = 0; c < k; c++) {
            const j = cornerNeighbors[cs + c];
            if (j <= i || plate[j] === plate[i] || j < 0) continue;
            const idA = cornerIds[cs + c], idB = cornerIds[cs + ((c + 1) % k)];
            b.addEdge(
              cornerDirs[idA * 3], cornerDirs[idA * 3 + 1], cornerDirs[idA * 3 + 2], cornerRadius(idA) + 0.004,
              cornerDirs[idB * 3], cornerDirs[idB * 3 + 1], cornerDirs[idB * 3 + 2], cornerRadius(idB) + 0.004,
              0.0052, 2,
            );
          }
        }
        this.addRibbonMesh(b, this.plateBorderMat, 2);
      } else {
        const b = new RibbonBuilder();
        b.vertexColors = true;
        const hot = toLinear([1.0, 0.43, 0.3]), cold = toLinear([0.32, 0.82, 0.9]), neutral = toLinear([0.88, 0.75, 0.48]);
        for (let i = 0; i < n; i++) {
          const cs = cornerOffsets[i], k = cornerOffsets[i + 1] - cs;
          for (let c = 0; c < k; c++) {
            const j = cornerNeighbors[cs + c];
            if (j <= i || plate[j] === plate[i] || j < 0) continue;
            const idA = cornerIds[cs + c], idB = cornerIds[cs + ((c + 1) % k)];
            const act = tect.boundary[i];
            const col = act > 0.015 ? hot : act < -0.015 ? cold : neutral;
            b.addEdge(
              cornerDirs[idA * 3], cornerDirs[idA * 3 + 1], cornerDirs[idA * 3 + 2], cornerRadius(idA) + 0.005,
              cornerDirs[idB * 3], cornerDirs[idB * 3 + 1], cornerDirs[idB * 3 + 2], cornerRadius(idB) + 0.005,
              topo.subdivisions >= 6 ? 0.0072 : 0.0062, 2, col, col,
            );
          }
        }
        this.addRibbonMesh(b, this.plateVertMat, 3);
      }
    }

    // Rivers (climate & ecology maps, plus settlement basemap) ---------------------------
    if (this.views.climate) {
      const showRivers = (stage === 2 && (layer === 'biomes' || layer === 'rivers'))
        || (stage === 3 && layer === 'living')
        || (stage === 4 && (layer === 'settlements' || layer === 'provisions'));
      if (showRivers) {
        const clim = this.views.climate;
        const b = new RibbonBuilder();
        // Scale ribbon width with upstream catchment so creeks stay hair-thin and trunk rivers read clearly.
        const flow = clim.flowAreaKm2;
        let minLog = Infinity, maxLog = 0;
        for (let i = 0; i < n; i++) {
          if (clim.river[i] !== 1) continue;
          const lv = Math.log1p(flow[i]);
          if (lv < minLog) minLog = lv;
          if (lv > maxLog) maxLog = lv;
        }
        const span = Math.max(0.5, maxLog - minLog);
        const baseW = stage === 2 ? (layer === 'rivers' ? 0.0034 : 0.0026) : 0.0022;
        const maxW = stage === 2 ? (layer === 'rivers' ? 0.0084 : 0.0060) : 0.0048;
        for (let i = 0; i < n; i++) {
          if (clim.river[i] !== 1) continue;
          const d = clim.flowTo[i];
          if (d < 0) continue;
          const frac = Math.pow(clamp01((Math.log1p(flow[i]) - minLog) / span), 0.75);
          const width = baseW + (maxW - baseW) * frac;
          b.addEdge(
            centers[i * 3], centers[i * 3 + 1], centers[i * 3 + 2], cellRadius(i) + 0.011,
            centers[d * 3], centers[d * 3 + 1], centers[d * 3 + 2], cellRadius(d) + 0.011,
            width, 2,
          );
        }
        this.addRibbonMesh(b, this.riverMat, 2);
      }
    }

    // Civilisation routes and realm borders ---------------------------------------------
    if (stage === 4 && this.views.civilization && this.views.climate) {
      const civ = this.views.civilization;
      const clim = this.views.climate;
      if (layer !== 'realms') {
        const roads = new RibbonBuilder();
        for (let i = 0; i < civ.roads.length; i += 2) {
          const a = civ.roads[i], b = civ.roads[i + 1];
          roads.addEdge(
            centers[a * 3], centers[a * 3 + 1], centers[a * 3 + 2], cellRadius(a) + 0.014,
            centers[b * 3], centers[b * 3 + 1], centers[b * 3 + 2], cellRadius(b) + 0.014,
            0.0044, 2,
          );
        }
        this.addRibbonMesh(roads, this.roadMat, 4);
        const sea = new RibbonBuilder();
        for (let i = 0; i < civ.seaRoutes.length; i += 2) {
          const a = civ.seaRoutes[i], b = civ.seaRoutes[i + 1];
          sea.addEdge(
            centers[a * 3], centers[a * 3 + 1], centers[a * 3 + 2], cellRadius(a) + 0.011,
            centers[b * 3], centers[b * 3 + 1], centers[b * 3 + 2], cellRadius(b) + 0.011,
            0.0036, 2,
          );
        }
        this.addRibbonMesh(sea, this.seaMat, 3);
      } else {
        const b = new RibbonBuilder();
        const biome = clim.biome;
        const realmOf = civ.realmOf;
        for (let i = 0; i < n; i++) {
          if (!isLandBiome(biome[i])) continue;
          const cs = cornerOffsets[i], k = cornerOffsets[i + 1] - cs;
          for (let c = 0; c < k; c++) {
            const j = cornerNeighbors[cs + c];
            if (j <= i || j < 0 || !isLandBiome(biome[j]) || realmOf[j] === realmOf[i]) continue;
            const idA = cornerIds[cs + c], idB = cornerIds[cs + ((c + 1) % k)];
            b.addEdge(
              cornerDirs[idA * 3], cornerDirs[idA * 3 + 1], cornerDirs[idA * 3 + 2], cornerRadius(idA) + 0.006,
              cornerDirs[idB * 3], cornerDirs[idB * 3 + 1], cornerDirs[idB * 3 + 2], cornerRadius(idB) + 0.006,
              topo.subdivisions >= 6 ? 0.0076 : 0.0066, 2,
            );
          }
        }
        this.addRibbonMesh(b, this.realmBorderMat, 3);
      }
    }
  }

  // ---------------------------------------------------------------------------------
  // Markers, conflict halos, labels
  // ---------------------------------------------------------------------------------

  private disposeMarkers(): void {
    for (const child of this.markersGroup.children) {
      (child as THREE.InstancedMesh).dispose?.();
    }
    this.markersGroup.clear();
  }

  private makeInstances(kind: string, count: number): THREE.InstancedMesh {
    const geo = this.markerGeos.get(kind)!;
    const mat = this.markerMats.get(kind)!;
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    if (kind === 'ring') mesh.renderOrder = 4;
    return mesh;
  }

  private updateMarkers(): void {
    this.disposeMarkers();
    if (this.stage !== 4 || !this.views.civilization || !this.topology || !this.surface) return;
    const civ = this.views.civilization;
    const topo = this.topology;
    const centers = topo.centers;
    const allowedKinds = new Set(MARKER_KINDS_BY_LAYER[this.layer] ?? MARKER_KINDS_BY_LAYER.settlements);
    const showConflicts = this.layer !== 'travel';
    const buckets: Record<string, Array<{ cell: number; sx: number; sy: number }>> = {
      village: [], town: [], capital: [], castle: [],
    };

    for (const s of civ.settlements) {
      if (!allowedKinds.has(s.kind)) continue;
      buckets[s.kind].push({ cell: s.cell, sx: 1, sy: 1 });
    }
    for (const [kind, items] of Object.entries(buckets)) {
      if (items.length === 0) continue;
      const mesh = this.makeInstances(kind, items.length);
      for (let i = 0; i < items.length; i++) {
        const cell = items[i].cell;
        const dx = centers[cell * 3], dy = centers[cell * 3 + 1], dz = centers[cell * 3 + 2];
        const r = this.radiusForRel(this.cellRel[cell]) + (kind === 'village' ? 0.006 : kind === 'castle' ? 0.003 : 0.008);
        this.v1.set(dx, dy, dz);
        this.v2.copy(this.v1).multiplyScalar(r);
        this.q1.setFromUnitVectors(this.up, this.v1).normalize();
        // Octahedra point radially outward too, giving them a faceted "gem on the surface" look.
        const s = kind === 'village' ? 0.88 + 0.3 * (((cell * 2654435761) >>> 0) / 4294967296) : 1;
        this.scale1.setScalar(s);
        this.m1.compose(this.v2, this.q1, this.scale1);
        mesh.setMatrixAt(i, this.m1);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.markersGroup.add(mesh);
    }

    if (showConflicts && civ.conflicts.length > 0) {
      const ringMesh = this.makeInstances('ring', civ.conflicts.length);
      const gemMesh = this.makeInstances('conflict', civ.conflicts.length);
      for (let i = 0; i < civ.conflicts.length; i++) {
        const c = civ.conflicts[i];
        const cell = c.cell;
        const dx = centers[cell * 3], dy = centers[cell * 3 + 1], dz = centers[cell * 3 + 2];
        const selected = c.id === this.selectedConflictId;
        const r = this.radiusForRel(this.cellRel[cell]) + 0.015;
        this.v1.set(dx, dy, dz);
        this.v2.copy(this.v1).multiplyScalar(r);
        // Ring torus lies in XY plane, so its normal (+Z) must point radially outward.
        // The selected conflict hides its small static ring; the animated halo takes over.
        this.q1.setFromUnitVectors(this.forward, this.v1).normalize();
        this.scale1.setScalar(selected ? 0.0001 : 1);
        this.m1.compose(this.v2, this.q1, this.scale1);
        ringMesh.setMatrixAt(i, this.m1);
        this.q1.setFromUnitVectors(this.up, this.v1).normalize();
        this.scale1.setScalar(selected ? 1.3 : 0.82);
        this.m1.compose(this.v1.clone().multiplyScalar(r + 0.012), this.q1, this.scale1);
        gemMesh.setMatrixAt(i, this.m1);
      }
      ringMesh.instanceMatrix.needsUpdate = true;
      gemMesh.instanceMatrix.needsUpdate = true;
      this.markersGroup.add(ringMesh, gemMesh);
    }
  }

  private updateSelectedRing(): void {
    const civ = this.views.civilization;
    if (this.stage !== 4 || !civ || !this.topology || !this.surface || this.selectedConflictId === null || this.layer === 'travel') {
      this.selectedRing.visible = false;
      return;
    }
    const conflict = civ.conflicts.find((c) => c.id === this.selectedConflictId);
    if (!conflict) { this.selectedRing.visible = false; return; }
    const centers = this.topology.centers;
    const cell = conflict.cell;
    this.v1.set(centers[cell * 3], centers[cell * 3 + 1], centers[cell * 3 + 2]);
    this.v2.copy(this.v1).multiplyScalar(this.radiusForRel(this.cellRel[cell]) + 0.022);
    this.selectedRing.position.copy(this.v2);
    this.selectedRing.quaternion.setFromUnitVectors(this.forward, this.v1).normalize();
    this.selectedRing.visible = true;
  }

  private clearLabels(): void {
    for (const l of this.labels) l.el.remove();
    this.labels = [];
  }

  private rebuildLabels(): void {
    this.clearLabels();
    if (this.stage !== 4 || !this.views.civilization || !this.topology || !this.surface) return;
    const civ = this.views.civilization;
    const allowed = new Set<string>(LABEL_KINDS_BY_LAYER[this.layer] ?? []);
    const makeLabel = (text: string, kind: LabelItem['kind'], cell: number, priority: number): void => {
      const el = document.createElement('div');
      el.className = `globe-label globe-label--${kind}`;
      el.textContent = text;
      this.labelLayer.appendChild(el);
      const pxPerChar = kind === 'capital' ? 6.2 : kind === 'conflict' ? 6.0 : 5.9;
      const width = Math.min(230, text.length * pxPerChar + (kind === 'capital' ? 18 : 14));
      this.labels.push({
        el, cell, kind, priority, halfWidth: width / 2,
        height: kind === 'capital' ? 20 : kind === 'conflict' ? 22 : 18,
        lift: kind === 'conflict' ? 34 : kind === 'capital' ? 26 : kind === 'castle' ? 20 : 16,
      });
    };
    const settlements = civ.settlements
      .filter((s) => allowed.has(s.kind))
      .sort((a, b) => (a.kind === 'capital' ? 0 : a.kind === 'town' ? 1 : 2) - (b.kind === 'capital' ? 0 : b.kind === 'town' ? 1 : 2));
    for (const s of settlements) {
      makeLabel(s.name, s.kind as LabelItem['kind'], s.cell, s.kind === 'capital' ? 50 : s.kind === 'town' ? 30 : 12);
    }
    if (this.selectedConflictId !== null && this.layer !== 'travel') {
      const conflict = civ.conflicts.find((c) => c.id === this.selectedConflictId);
      if (conflict) makeLabel(conflict.title, 'conflict', conflict.cell, 95);
    }
    this.labels.sort((a, b) => b.priority - a.priority);
  }

  private updateLabels(): void {
    if (this.labels.length === 0 || !this.topology || !this.surface) return;
    const w = this.viewWidth, h = this.viewHeight;
    const centers = this.topology.centers;
    const cam = this.camera.position;
    const placed: Array<[number, number, number, number]> = [];

    for (const l of this.labels) {
      const cell = l.cell;
      const dx = centers[cell * 3], dy = centers[cell * 3 + 1], dz = centers[cell * 3 + 2];
      const r = this.radiusForRel(this.cellRel[cell]) + 0.05;
      const px = dx * r, py = dy * r, pz = dz * r;
      // Hide labels on the far side of the planet.
      if (dx * (cam.x - px) + dy * (cam.y - py) + dz * (cam.z - pz) <= 0.025) {
        l.el.style.display = 'none';
        continue;
      }
      this.v1.set(px, py, pz).project(this.camera);
      if (this.v1.z > 1.2 || this.v1.x < -1.08 || this.v1.x > 1.08 || this.v1.y < -1.12 || this.v1.y > 1.12) {
        l.el.style.display = 'none';
        continue;
      }
      const x = (this.v1.x * 0.5 + 0.5) * w;
      const y = (-this.v1.y * 0.5 + 0.5) * h - l.lift;
      const left = x - l.halfWidth, right = x + l.halfWidth, top = y - l.height, bottom = y;
      let collides = false;
      for (const [pl, pt, pr, pb] of placed) {
        if (left < pr + 3 && right + 3 > pl && top < pb + 2 && bottom + 2 > pt) { collides = true; break; }
      }
      if (collides) {
        l.el.style.display = 'none';
        continue;
      }
      placed.push([left, top, right, bottom]);
      l.el.style.display = 'block';
      l.el.style.left = `${x.toFixed(1)}px`;
      l.el.style.top = `${y.toFixed(1)}px`;
    }
  }
}
