import * as THREE from 'three';
import {
  parseObstacles,
  parseTerrainGrid,
  sampleMeshHeight,
  type TerrainGrid,
} from '../sim/obstacles';
import {
  STATE_IDX,
  STATE_LEN,
  type CameraMode,
  type GraphicsPreset,
  type TargetZone,
  type TimeOfDay,
} from '../sim/protocol';
import type { PadSite, WorldMeta } from '../game/world';
import { simPosToThree, simQuatToThreeMesh } from './coords';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { QUALITY, type QualityConfig } from './quality';
import { SkyRig } from './sky';
import { PostFx } from './post';
import {
  createTerrainMaterial,
  getTerrainTextures,
  setTextureAnisotropy,
} from './terrainMaterial';
import {
  buildingUniforms,
  createBuildingMaterial,
  createCanopyMaterial,
  createConiferCanopyGeometry,
  createRockGeometry,
  createTrunkGeometry,
  createTrunkMaterial,
  windUniforms,
  type OnBeforeCompile,
} from './vegetation';
import { createWaterMaterial, waterUniforms } from './water';

const SKY_COLOR = 0x9db4c8;
const FOG_DENSITY = 0.00145;

/** Distance from the drone origin down to the bottom of its landing legs. */
const LEG_DROP = 0.075;
const PAD_TOP_M = 0.14;
const PAD_RADIUS_M = 4.2;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep01(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class DroneScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;

  private readonly fpvCamera: THREE.PerspectiveCamera;
  private readonly chaseCamera: THREE.PerspectiveCamera;
  private readonly mapCamera: THREE.OrthographicCamera;
  private readonly titleCamera: THREE.PerspectiveCamera;
  private cameraMode: CameraMode = 'fpv';

  private baseFovDeg = 95;
  private currentFovDeg = 95;
  private uptiltDeg = 25;
  private speedFovEnabled = true;
  private speedFovMaxDeg = 18;

  private titleCinematic = false;
  private titleTime = 0;

  private hemiLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;

  // Phase D graphics: sky, shadows, post
  private skyRig!: SkyRig;
  private quality: QualityConfig = QUALITY.medium;
  private preset: GraphicsPreset = 'medium';
  private csm: CSM | null = null;
  private csmDirty = true;
  private postFx: PostFx | null = null;
  private postCamera: THREE.Camera | null = null;
  private pixelRatioCap = 2;
  private todInit = false;
  private elapsed = 0;
  /** Materials with their own onBeforeCompile (terrain, trees, buildings, water). */
  private readonly customCompile = new WeakMap<THREE.Material, OnBeforeCompile>();
  /** Lit materials currently patched for CSM. */
  private readonly csmApplied = new Set<THREE.Material>();

  private readonly worldGroup = new THREE.Group();
  private readonly missionGroup = new THREE.Group();
  private terrainGrid: TerrainGrid | null = null;
  private worldMeta: WorldMeta | null = null;

  // Mission navigation visuals
  private activePad: PadSite | null = null;
  private activeVerb: 'PICKUP' | 'DELIVER' | null = null;
  private currentTargetZone: TargetZone | null = null;
  private beaconMesh: THREE.Mesh | null = null;
  private objectivePadRing: THREE.Mesh | null = null;
  private mapSearchCircleMesh: THREE.Mesh | null = null;
  private mapSearchBorderMesh: THREE.LineLoop | null = null;

  // Drone visual assembly
  private readonly droneRoot = new THREE.Group();
  private readonly fpvMount = new THREE.Group();
  private readonly rotors: THREE.Object3D[] = [];
  private statusLedMat!: THREE.MeshBasicMaterial;

  // Border wall + distant skirt
  private borderWalls: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial; axis: 'x' | 'y'; sign: number }> = [];
  private borderHalfM = 460;
  private pads: Array<{ x: number; y: number; h: number }> = [];

  // Chase camera spring state
  private readonly chasePos = new THREE.Vector3(0, 4, 8);
  private readonly chaseVel = new THREE.Vector3();
  private readonly chaseLook = new THREE.Vector3(0, 1, 0);
  private chaseInitialized = false;

  // Snapshot interpolation buffers
  private readonly prevState = new Float64Array(STATE_LEN);
  private readonly currState = new Float64Array(STATE_LEN);
  private readonly interpState = new Float64Array(STATE_LEN);
  private prevRecvMs = 0;
  private currRecvMs = 0;
  private snapshotIntervalMs = 8;
  private hasState = false;

  // Scratch math objects
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuatA = new THREE.Quaternion();
  private readonly tmpQuatB = new THREE.Quaternion();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpDesiredChase = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();
  private readonly titleEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 0.62;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY_COLOR);
    this.scene.fog = new THREE.FogExp2(SKY_COLOR, FOG_DENSITY);

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.fpvCamera = new THREE.PerspectiveCamera(this.baseFovDeg, aspect, 0.08, 1600);
    this.chaseCamera = new THREE.PerspectiveCamera(72, aspect, 0.15, 1600);
    this.titleCamera = new THREE.PerspectiveCamera(62, aspect, 0.2, 1600);
    const orthoHalf = 95;
    this.mapCamera = new THREE.OrthographicCamera(
      -orthoHalf * aspect,
      orthoHalf * aspect,
      orthoHalf,
      -orthoHalf,
      1,
      900,
    );
    this.mapCamera.up.set(0, 0, -1); // North up (-Z_three = +Y_sim)

    this.setupLights();
    this.buildDroneModel();
    this.scene.add(this.worldGroup);
    this.scene.add(this.missionGroup);
    this.initMissionVisualObjects();
    this.buildFlatFallbackTerrain();
    this.applyQuality('medium');
    this.skyRig.setTarget('midday', true);
    this.applyAtmosphere();

    window.addEventListener('resize', this.handleResize);
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.clearWorldGroup();
    this.clearMissionGroup();
    this.teardownCsm();
    this.postFx?.dispose();
    this.postFx = null;
    this.skyRig.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const aspect = w / h;
    this.renderer.setSize(w, h);

    this.fpvCamera.aspect = aspect;
    this.fpvCamera.updateProjectionMatrix();

    this.chaseCamera.aspect = aspect;
    this.chaseCamera.updateProjectionMatrix();

    this.titleCamera.aspect = aspect;
    this.titleCamera.updateProjectionMatrix();

    const orthoHalf = 95;
    this.mapCamera.left = -orthoHalf * aspect;
    this.mapCamera.right = orthoHalf * aspect;
    this.mapCamera.top = orthoHalf;
    this.mapCamera.bottom = -orthoHalf;
    this.mapCamera.updateProjectionMatrix();

    this.postFx?.setSize(w, h);
    this.csmDirty = true;
  };

  private setupLights(): void {
    this.hemiLight = new THREE.HemisphereLight(0xd9e8f5, 0x3b4236, 0.75);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4e0, 1.55);
    this.sunLight.position.set(160, 260, 140);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 700;
    const d = 240;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.35;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.skyRig = new SkyRig(this.renderer);
    this.scene.add(this.skyRig.mesh);
  }

  private buildDroneModel(): void {
    // Local axes: +X right, +Y up, -Z forward
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x1d232a,
      roughness: 0.55,
      metalness: 0.35,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xe67e22,
      roughness: 0.4,
      metalness: 0.2,
    });
    const rotorMat = new THREE.MeshStandardMaterial({
      color: 0x9bb0c1,
      transparent: true,
      opacity: 0.52,
      roughness: 0.2,
      side: THREE.DoubleSide,
    });

    // Central fuselage
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.26), carbonMat);
    body.castShadow = true;
    this.droneRoot.add(body);

    // Top orange canopy / nose marker
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.035, 0.14), accentMat);
    canopy.position.set(0, 0.04, -0.04);
    canopy.castShadow = true;
    this.droneRoot.add(canopy);

    // Status LED on rear
    this.statusLedMat = new THREE.MeshBasicMaterial({ color: 0x2ecc71 });
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.02), this.statusLedMat);
    led.position.set(0, 0.02, 0.135);
    this.droneRoot.add(led);

    // X-frame arms & motors
    const armAngles = [Math.PI * 0.25, -Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.75];
    const armLen = 0.2; // prop tips reach ~0.3 m = engine DRONE_RADIUS_M
    for (let i = 0; i < 4; i++) {
      const ang = armAngles[i];
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.018, armLen * 2), carbonMat);
      arm.rotation.y = ang;
      if (i < 2) this.droneRoot.add(arm);

      const mx = Math.sin(ang) * armLen;
      const mz = -Math.cos(ang) * armLen;

      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.035, 12), carbonMat);
      motor.position.set(mx, 0.02, mz);
      motor.castShadow = true;
      this.droneRoot.add(motor);

      const propGroup = new THREE.Group();
      propGroup.position.set(mx, 0.042, mz);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.005, 0.022), accentMat);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.105, 16), rotorMat);
      disc.rotation.x = -Math.PI / 2;
      propGroup.add(blade, disc);
      this.droneRoot.add(propGroup);
      this.rotors.push(propGroup);
    }

    // Landing legs: skids reach LEG_DROP below the body centre
    for (const sx of [-1, 1]) {
      const skid = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.24), carbonMat);
      skid.position.set(sx * 0.085, -LEG_DROP + 0.007, 0);
      this.droneRoot.add(skid);
      for (const sz of [-1, 1]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.012, LEG_DROP - 0.02, 0.012), carbonMat);
        strut.position.set(sx * 0.085, -(LEG_DROP - 0.02) / 2 - 0.01, sz * 0.09);
        this.droneRoot.add(strut);
      }
    }

    // FPV camera mount slightly forward of nose so fuselage does not block center view
    this.fpvMount.position.set(0, 0.05, -0.15);
    this.fpvMount.rotation.x = THREE.MathUtils.degToRad(this.uptiltDeg);
    this.fpvMount.add(this.fpvCamera);
    this.droneRoot.add(this.fpvMount);

    this.scene.add(this.droneRoot);
  }

  private clearWorldGroup(): void {
    this.borderWalls = [];
    this.pads = [];
    while (this.worldGroup.children.length > 0) {
      const child = this.worldGroup.children[0];
      this.worldGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.InstancedMesh) {
        this.forgetMaterials(child.material);
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          for (const m of child.material) m.dispose();
        } else {
          child.material.dispose();
        }
      }
    }
  }

  private clearMissionGroup(): void {
    while (this.missionGroup.children.length > 0) {
      const child = this.missionGroup.children[0];
      this.missionGroup.remove(child);
      if (
        child instanceof THREE.Mesh ||
        child instanceof THREE.Line ||
        child instanceof THREE.LineLoop
      ) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          for (const m of child.material) m.dispose();
        } else {
          child.material.dispose();
        }
      }
    }
    this.beaconMesh = null;
    this.objectivePadRing = null;
    this.mapSearchCircleMesh = null;
    this.mapSearchBorderMesh = null;
  }

  private initMissionVisualObjects(): void {
    this.clearMissionGroup();

    // Tall translucent landing beacon (visible only within 60m of active objective pad)
    const beaconGeo = new THREE.CylinderGeometry(2.1, 2.4, 54, 24, 1, true);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0x3fb97b,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    this.beaconMesh.visible = false;
    this.missionGroup.add(this.beaconMesh);

    // Objective pad highlight ring (hidden in Map camera view)
    const padRingGeo = new THREE.RingGeometry(3.4, 4.1, 32);
    padRingGeo.rotateX(-Math.PI / 2);
    const padRingMat = new THREE.MeshBasicMaterial({
      color: 0x3fb97b,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    this.objectivePadRing = new THREE.Mesh(padRingGeo, padRingMat);
    this.objectivePadRing.visible = false;
    this.missionGroup.add(this.objectivePadRing);

    // Map-view fuzzy search circle fill + outline (normalized radius=1, scaled per targetZone)
    const fillGeo = new THREE.CircleGeometry(1, 48);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xf0a500,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.mapSearchCircleMesh = new THREE.Mesh(fillGeo, fillMat);
    this.mapSearchCircleMesh.visible = false;
    this.missionGroup.add(this.mapSearchCircleMesh);

    const pts: THREE.Vector3[] = [];
    const segs = 64;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    const borderGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const borderMat = new THREE.LineBasicMaterial({
      color: 0xf0a500,
      transparent: true,
      opacity: 0.9,
    });
    this.mapSearchBorderMesh = new THREE.LineLoop(borderGeo, borderMat);
    this.mapSearchBorderMesh.visible = false;
    this.missionGroup.add(this.mapSearchBorderMesh);
  }

  setMissionVisuals(
    zone: TargetZone | null,
    activePad: PadSite | null,
    verb: 'PICKUP' | 'DELIVER' | null,
  ): void {
    this.currentTargetZone = zone;
    this.activePad = activePad;
    this.activeVerb = verb;

    const colorHex = verb === 'DELIVER' ? 0xf0a500 : 0x3fb97b;
    if (this.beaconMesh) {
      (this.beaconMesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    }
    if (this.objectivePadRing) {
      (this.objectivePadRing.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    }
    if (this.mapSearchCircleMesh) {
      (this.mapSearchCircleMesh.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    }
    if (this.mapSearchBorderMesh) {
      (this.mapSearchBorderMesh.material as THREE.LineBasicMaterial).color.setHex(colorHex);
    }

    if (activePad) {
      const padH = this.terrainGrid
        ? sampleMeshHeight(this.terrainGrid, activePad.x, activePad.y)
        : 0;
      if (this.beaconMesh) {
        simPosToThree(activePad.x, activePad.y, padH + 27, this.beaconMesh.position);
      }
      if (this.objectivePadRing) {
        simPosToThree(activePad.x, activePad.y, padH + 0.17, this.objectivePadRing.position);
      }
    }

    if (zone && zone.showCircle && this.mapSearchCircleMesh && this.mapSearchBorderMesh) {
      const cz = this.terrainGrid
        ? sampleMeshHeight(this.terrainGrid, zone.x, zone.y)
        : 0;
      const yPos = Math.max(cz, this.worldMeta?.lake.waterLevelZ ?? 0) + 18;
      simPosToThree(zone.x, zone.y, yPos, this.mapSearchCircleMesh.position);
      this.mapSearchCircleMesh.scale.set(zone.radiusM, 1, zone.radiusM);

      simPosToThree(zone.x, zone.y, yPos + 0.2, this.mapSearchBorderMesh.position);
      this.mapSearchBorderMesh.scale.set(zone.radiusM, 1, zone.radiusM);
    }
  }

  private buildFlatFallbackTerrain(): void {
    this.clearWorldGroup();
    this.terrainGrid = null;
    const size = 1000;
    const geo = new THREE.PlaneGeometry(size, size, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x4b5c43,
      roughness: 0.92,
      metalness: 0.0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.worldGroup.add(mesh);
    this.addPadDisc(0, 0, 0, true);
  }

  private addPadDisc(xSim: number, ySim: number, padHeight: number, isLaunch = false): void {
    this.pads.push({ x: xSim, y: ySim, h: padHeight + PAD_TOP_M });
    // Extend the disc 1.2 m downward so it stays embedded on slopes; top surface at padHeight + PAD_TOP_M.
    const padGeo = new THREE.CylinderGeometry(PAD_RADIUS_M, 4.6, 1.2 + PAD_TOP_M, 24);
    const padMat = new THREE.MeshStandardMaterial({
      color: isLaunch ? 0x2e363f : 0x39434d,
      roughness: 0.85,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    simPosToThree(xSim, ySim, padHeight + PAD_TOP_M - (1.2 + PAD_TOP_M) / 2, pad.position);
    pad.receiveShadow = true;
    this.worldGroup.add(pad);

    const ringGeo = new THREE.RingGeometry(2.6, 3.0, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: isLaunch ? 0xf0a500 : 0x6c7c8c,
      transparent: !isLaunch,
      opacity: isLaunch ? 1.0 : 0.65,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    simPosToThree(xSim, ySim, padHeight + PAD_TOP_M + 0.02, ring.position);
    this.worldGroup.add(ring);
  }

  private buildBorderAndSkirt(grid: TerrainGrid | null, meta: WorldMeta | null): void {
    const sizeM = grid?.size_m ?? meta?.sizeM ?? 1000;
    const B = 0.46 * sizeM;
    this.borderHalfM = B;
    const wallH = 160;
    const defs: Array<{ axis: 'x' | 'y'; sign: number }> = [
      { axis: 'x', sign: 1 },
      { axis: 'x', sign: -1 },
      { axis: 'y', sign: 1 },
      { axis: 'y', sign: -1 },
    ];
    for (const d of defs) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        uniforms: { uTime: { value: 0 }, uStrength: { value: 0 } },
        vertexShader:
          'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `
          varying vec2 vUv; uniform float uTime; uniform float uStrength;
          void main(){
            float bands = 0.5 + 0.5 * sin((vUv.y * 40.0 - uTime * 1.6) + vUv.x * 120.0);
            float grid = step(0.94, fract(vUv.x * 160.0)) + step(0.94, fract(vUv.y * 24.0));
            float fadeTop = smoothstep(1.0, 0.45, vUv.y);
            float a = (0.10 + 0.18 * bands + 0.25 * clamp(grid, 0.0, 1.0)) * fadeTop * uStrength;
            gl_FragColor = vec4(1.0, 0.36, 0.2, a);
          }`,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2 * B, wallH), mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      if (d.axis === 'x') {
        mesh.rotation.y = Math.PI / 2;
        mesh.position.set(d.sign * B, wallH * 0.5 - 30, 0);
      } else {
        mesh.position.set(0, wallH * 0.5 - 30, -d.sign * B);
      }
      this.worldGroup.add(mesh);
      this.borderWalls.push({ mesh, mat, axis: d.axis, sign: d.sign });
    }

    // Distant hills skirt beyond the terrain edge so the horizon is not empty.
    const half = sizeM * 0.5;
    const segs = 160;
    const rings = 7;
    const reach = 1400;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let r = 0; r <= rings; r++) {
      const f = r / rings;
      const radius = half + f * f * reach;
      for (let s = 0; s < segs; s++) {
        const th = (s / segs) * Math.PI * 2;
        const dx = Math.cos(th);
        const dy = Math.sin(th);
        const m = Math.max(Math.abs(dx), Math.abs(dy));
        const x = (dx / m) * radius;
        const y = (dy / m) * radius;
        const edgeH = grid ? sampleMeshHeight(grid, x, y) : 0;
        const noise =
          Math.sin(x * 0.006 + 1.3) * Math.cos(y * 0.005) * 0.5 +
          Math.sin(x * 0.013 - y * 0.011) * 0.3 +
          Math.sin(y * 0.021 + x * 0.007) * 0.2;
        const rise = Math.min(1, f * 2.2);
        const h =
          r === 0
            ? edgeH - 0.3
            : edgeH * (1 - rise) + (edgeH + 18 + 55 * (0.5 + noise)) * rise * (0.3 + f);
        pos.push(x, h, -y);
        const t = clamp(h / 90, 0, 1);
        col.push(0.2 + t * 0.14, 0.27 + t * 0.1, 0.2 + t * 0.12);
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const s2 = (s + 1) % segs;
        const a = r * segs + s;
        const b = r * segs + s2;
        const c2 = (r + 1) * segs + s;
        const d2 = (r + 1) * segs + s2;
        idx.push(a, b, c2, b, d2, c2);
      }
    }
    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    skirtGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    skirtGeo.setIndex(idx);
    skirtGeo.computeVertexNormals();
    const skirt = new THREE.Mesh(
      skirtGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }),
    );
    skirt.receiveShadow = false;
    this.worldGroup.add(skirt);
  }

  /** Rendered ground height (terrain mesh or pad top) used to keep the drone out of the ground. */
  private groundAt(xSim: number, ySim: number): number {
    let h = sampleMeshHeight(this.terrainGrid, xSim, ySim);
    for (const p of this.pads) {
      if (Math.hypot(xSim - p.x, ySim - p.y) <= PAD_RADIUS_M && p.h > h) h = p.h;
    }
    return h;
  }

  private updateBorderWalls(xSim: number, ySim: number): void {
    const t = performance.now() * 0.001;
    for (const w of this.borderWalls) {
      // distance to this wall along its axis (negative when beyond it)
      const d = this.borderHalfM - w.sign * (w.axis === 'x' ? xSim : ySim);
      const strength = clamp(1 - d / 90, 0, 1);
      w.mat.uniforms.uTime.value = t;
      w.mat.uniforms.uStrength.value = strength;
      w.mesh.visible = strength > 0.001;
    }
  }

  loadWorld(terrainJson: string, obstaclesJson: string, meta: WorldMeta | null = null): void {
    this.clearWorldGroup();
    this.worldMeta = meta;

    const grid = parseTerrainGrid(terrainJson);
    this.terrainGrid = grid;

    if (!grid) {
      this.buildFlatFallbackTerrain();
    } else {
      const { size_m, n, heights } = grid;
      const geo = new THREE.BufferGeometry();
      const step = size_m / (n - 1);
      const positions = new Float32Array(n * n * 3);
      const splat = new Float32Array(n * n * 2); // x = lake sand mask, y = town/dirt mask
      const half = size_m * 0.5;

      for (let row = 0; row < n; row++) {
        for (let col = 0; col < n; col++) {
          const i = row * n + col;
          const xSim = -half + col * step;
          const ySim = -half + row * step;
          const h = heights[i] ?? 0;
          positions[i * 3] = xSim;
          positions[i * 3 + 1] = h;
          positions[i * 3 + 2] = -ySim;

          // Soft material masks consumed by the layered terrain shader (heights stay untouched).
          if (meta) {
            const dLake = Math.hypot(xSim - meta.lake.x, ySim - meta.lake.y);
            if (dLake < meta.lake.radius + 24) {
              splat[i * 2] = 1 - smoothstep01(meta.lake.waterLevelZ + 0.2, meta.lake.waterLevelZ + 2.6, h);
            }
            const dTown = Math.hypot(xSim - meta.town.x, ySim - meta.town.y);
            splat[i * 2 + 1] = 0.9 * (1 - smoothstep01(meta.town.radius - 4, meta.town.radius + 10, dTown));
          }
        }
      }

      // Triangles split along (col+1,row)-(col,row+1); sampleMeshHeight mirrors this exactly.
      const indices = new Uint32Array((n - 1) * (n - 1) * 6);
      let k = 0;
      for (let row = 0; row < n - 1; row++) {
        for (let col = 0; col < n - 1; col++) {
          const v00 = row * n + col;
          const v10 = v00 + 1;
          const v01 = v00 + n;
          const v11 = v01 + 1;
          indices[k++] = v00;
          indices[k++] = v10;
          indices[k++] = v01;
          indices[k++] = v10;
          indices[k++] = v11;
          indices[k++] = v01;
        }
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setIndex(new THREE.BufferAttribute(indices, 1));

      geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 2));
      geo.computeVertexNormals();

      const terrain = createTerrainMaterial();
      this.customCompile.set(terrain.material, terrain.onBeforeCompile);
      this.applyTerrainDetail(terrain.material);
      const mesh = new THREE.Mesh(geo, terrain.material);
      mesh.receiveShadow = true;
      this.worldGroup.add(mesh);

      // Launch pad at origin + contract pad discs
      this.addPadDisc(0, 0, sampleMeshHeight(grid, 0, 0), true);
      if (meta) {
        for (const pad of meta.pads) {
          this.addPadDisc(pad.x, pad.y, sampleMeshHeight(grid, pad.x, pad.y), false);
        }

        // Lake water plane at lake level
        const waterGeo = new THREE.CircleGeometry(meta.lake.radius + 16, 96);
        waterGeo.rotateX(-Math.PI / 2);
        const water = createWaterMaterial(meta.lake.x, -meta.lake.y, meta.lake.radius + 16);
        this.customCompile.set(water.material, water.onBeforeCompile);
        const waterMesh = new THREE.Mesh(waterGeo, water.material);
        simPosToThree(meta.lake.x, meta.lake.y, meta.lake.waterLevelZ, waterMesh.position);
        waterMesh.receiveShadow = true;
        this.worldGroup.add(waterMesh);
      }
    }

    const { trees, boxes, rocks } = parseObstacles(obstaclesJson, this.terrainGrid);

    if (trees.length > 0) {
      // Instance transforms below are unchanged (positions/radii/heights = obstacle data); only the
      // unit meshes are richer: tapered trunk + 5-tier conifer canopy that stays inside the unit volume.
      const trunkGeo = createTrunkGeometry();
      const trunkMat = createTrunkMaterial();
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
      trunkInst.castShadow = true;
      trunkInst.receiveShadow = true;

      const canopyGeo = createConiferCanopyGeometry();
      const canopy = createCanopyMaterial(true);
      this.customCompile.set(canopy.material, canopy.onBeforeCompile);
      const canopyInst = new THREE.InstancedMesh(canopyGeo, canopy.material, trees.length);
      canopyInst.castShadow = true;
      canopyInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      const treeTint = new THREE.Color();
      for (let i = 0; i < trees.length; i++) {
        const tr = trees[i];
        simPosToThree(tr.x, tr.y, tr.z + tr.trunkHeight * 0.5, dummy.position);
        dummy.rotation.set(0, i * 2.399, 0);
        dummy.scale.set(tr.trunkRadius, tr.trunkHeight, tr.trunkRadius);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);

        simPosToThree(
          tr.x,
          tr.y,
          tr.z + tr.trunkHeight * 0.6 + tr.canopyHeight * 0.5,
          dummy.position,
        );
        dummy.scale.set(tr.canopyRadius, tr.canopyHeight, tr.canopyRadius);
        dummy.updateMatrix();
        canopyInst.setMatrixAt(i, dummy.matrix);
        const j1 = Math.abs(Math.sin(i * 12.9898)) % 1;
        const j2 = Math.abs(Math.sin(i * 78.233)) % 1;
        treeTint.setRGB(0.78 + 0.3 * j1, 0.82 + 0.22 * j2, 0.72 + 0.2 * j1 * j2);
        canopyInst.setColorAt(i, treeTint);
      }

      trunkInst.instanceMatrix.needsUpdate = true;
      canopyInst.instanceMatrix.needsUpdate = true;
      if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
      this.worldGroup.add(trunkInst, canopyInst);
    }

    if (boxes.length > 0) {
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      const facade = createBuildingMaterial();
      this.customCompile.set(facade.material, facade.onBeforeCompile);
      const boxInst = new THREE.InstancedMesh(boxGeo, facade.material, boxes.length);
      boxInst.castShadow = true;
      boxInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      const palette = [0x6e7882, 0x7c848c, 0x8d7968, 0x5c6670];
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        simPosToThree(b.x, b.y, b.z + b.sz * 0.5, dummy.position);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.sx, b.sz, b.sy);
        dummy.updateMatrix();
        boxInst.setMatrixAt(i, dummy.matrix);
        tint.setHex(palette[i % palette.length]);
        boxInst.setColorAt(i, tint);
      }
      boxInst.instanceMatrix.needsUpdate = true;
      if (boxInst.instanceColor) boxInst.instanceColor.needsUpdate = true;
      this.worldGroup.add(boxInst);
    }

    if (rocks.length > 0) {
      const rockGeo = createRockGeometry();
      const rockMat = new THREE.MeshStandardMaterial({
        color: 0xb8b4ae,
        map: getTerrainTextures().rock,
        roughness: 0.93,
        metalness: 0.02,
      });
      const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
      rockInst.castShadow = true;
      rockInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < rocks.length; i++) {
        const r = rocks[i];
        simPosToThree(r.x, r.y, r.z + r.height * 0.5, dummy.position);
        dummy.rotation.set(0, (i * 0.9) % Math.PI, 0);
        dummy.scale.set(r.radius, r.height, r.radius);
        dummy.updateMatrix();
        rockInst.setMatrixAt(i, dummy.matrix);
      }
      rockInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(rockInst);
    }

    this.buildBorderAndSkirt(grid, meta);
    this.applyAtmosphere();

    // Re-apply mission visuals onto newly loaded terrain heights
    this.setMissionVisuals(this.currentTargetZone, this.activePad, this.activeVerb);
  }

  clearState(): void {
    this.hasState = false;
    this.chaseInitialized = false;
  }

  pushSnapshot(snapshot: Float64Array): void {
    const now = performance.now();
    if (!this.hasState) {
      this.prevState.set(snapshot);
      this.currState.set(snapshot);
      this.interpState.set(snapshot);
      this.prevRecvMs = now;
      this.currRecvMs = now;
      this.hasState = true;
      this.chaseInitialized = false;
      return;
    }

    this.prevState.set(this.currState);
    this.currState.set(snapshot);
    this.prevRecvMs = this.currRecvMs;
    this.currRecvMs = now;

    const dt = now - this.prevRecvMs;
    if (dt >= 2 && dt <= 60) {
      this.snapshotIntervalMs = this.snapshotIntervalMs * 0.8 + dt * 0.2;
    }
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.droneRoot.visible = true;
    // Hide central body in FPV? Keep rotors subtle or keep fpvMount ahead of nose (already ahead at -0.15)
  }

  setCameraSettings(
    uptiltDeg: number,
    fovDeg: number,
    speedFovEnabled = true,
    speedFovMaxDeg = 18,
  ): void {
    this.uptiltDeg = clamp(uptiltDeg, 0, 60);
    this.baseFovDeg = clamp(fovDeg, 60, 135);
    this.speedFovEnabled = speedFovEnabled;
    this.speedFovMaxDeg = clamp(speedFovMaxDeg, 0, 30);
    this.fpvMount.rotation.x = THREE.MathUtils.degToRad(this.uptiltDeg);
  }

  setTitleCinematic(active: boolean): void {
    this.titleCinematic = active;
    if (active) {
      this.droneRoot.visible = true;
      this.statusLedMat.color.setHex(0x2ecc71);
    }
  }

  private terrainMat: THREE.MeshStandardMaterial | null = null;
  private lastCam: THREE.Camera | null = null;
  private qualityApplied = false;

  setTimeOfDay(tod: TimeOfDay): void {
    // First call snaps; later changes ease (sun elevation, sky scattering, fog, lights, env).
    const snap = !this.todInit;
    this.todInit = true;
    this.skyRig.setTarget(tod, snap);
    this.applyAtmosphere();
  }

  setGraphicsSettings(pixelRatioCap: number, fogDistanceM: number, preset: GraphicsPreset): void {
    this.pixelRatioCap = clamp(pixelRatioCap, 0.75, 2.5);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = 1 / clamp(fogDistanceM, 250, 2000);
    }
    this.applyQuality(preset);
    this.applyPixelRatio();
  }

  private applyPixelRatio(): void {
    const pr = Math.min(window.devicePixelRatio || 1, this.pixelRatioCap, this.quality.maxPixelRatio);
    if (Math.abs(pr - this.renderer.getPixelRatio()) > 1e-3) {
      this.renderer.setPixelRatio(pr);
      this.postFx?.setSize(
        this.container.clientWidth || window.innerWidth,
        this.container.clientHeight || window.innerHeight,
      );
      this.csmDirty = true;
    }
  }

  /** Applies a quality preset: shadows (single/CSM), post chain, terrain detail, anisotropy, wind. */
  private applyQuality(preset: GraphicsPreset): void {
    if (this.qualityApplied && preset === this.preset) return;
    const prevShadow = this.qualityApplied ? this.quality : null;
    this.qualityApplied = true;
    this.preset = preset;
    this.quality = QUALITY[preset] ?? QUALITY.medium;
    const q = this.quality;

    if (
      !prevShadow ||
      prevShadow.shadows !== q.shadows ||
      prevShadow.cascades !== q.cascades ||
      prevShadow.shadowMapSize !== q.shadowMapSize ||
      prevShadow.shadowFar !== q.shadowFar
    ) {
      this.rebuildShadows();
    }
    this.setPostEnabled(q.post);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const t = getTerrainTextures();
    setTextureAnisotropy(
      [t.grass, t.dirt, t.rock, t.sand, t.grassN, t.rockN],
      Math.min(q.anisotropy, maxAniso),
    );
    if (this.terrainMat) this.applyTerrainDetail(this.terrainMat);
    windUniforms.uWindAmp.value = q.vegetationDetail ? 0.05 : 0;
    this.applyPixelRatio();
    this.applyAtmosphere();
  }

  private applyTerrainDetail(mat: THREE.MeshStandardMaterial): void {
    this.terrainMat = mat;
    mat.defines = mat.defines || {};
    const full = this.quality.terrainDetail === 1;
    const has = 'TERRAIN_FULL' in mat.defines;
    if (full && !has) {
      mat.defines.TERRAIN_FULL = 1;
      mat.needsUpdate = true;
    } else if (!full && has) {
      delete mat.defines.TERRAIN_FULL;
      mat.needsUpdate = true;
    }
  }

  private setPostEnabled(on: boolean): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (on && !this.postFx) {
      const cam = this.lastCam ?? this.fpvCamera;
      this.postFx = new PostFx(this.renderer, this.scene, cam);
      this.postFx.setSize(w, h);
      this.postCamera = cam;
      this.renderer.toneMapping = THREE.NoToneMapping;
    } else if (!on && this.postFx) {
      this.postFx.dispose();
      this.postFx = null;
      this.postCamera = null;
      this.renderer.toneMapping = THREE.AgXToneMapping;
    }
  }

  /** Pushes the current sky/TOD state into fog, lights, environment, exposure and window glow. */
  private applyAtmosphere(): void {
    const s = this.skyRig.state;
    if (this.scene.fog) this.scene.fog.color.copy(s.fog);
    if (this.scene.background instanceof THREE.Color) this.scene.background.copy(s.fog);
    this.hemiLight.color.copy(s.hemiSky);
    this.hemiLight.groundColor.copy(s.hemiGround);
    this.hemiLight.intensity = s.hemiI;
    this.sunLight.color.copy(s.sunColor);
    this.sunLight.intensity = s.sunI;
    if (this.csm) {
      this.csm.lightDirection.copy(s.sunDir).negate();
      for (const l of this.csm.lights) {
        l.color.copy(s.sunColor);
        l.intensity = s.sunI;
      }
    }
    this.scene.environmentIntensity = s.envI;
    this.renderer.toneMappingExposure = this.postFx ? 1 : s.exposure;
    this.postFx?.setExposure(s.exposure);
    buildingUniforms.uWindows.value = s.windows;
  }

  private rebuildShadows(): void {
    this.teardownCsm();
    const q = this.quality;
    const sun = this.sunLight;
    if (q.shadows === 'csm') {
      sun.visible = false;
      sun.castShadow = false;
      const cam = this.lastCam ?? this.fpvCamera;
      this.csm = new CSM({
        camera: cam,
        parent: this.scene,
        cascades: q.cascades,
        maxFar: q.shadowFar,
        mode: 'practical',
        shadowMapSize: q.shadowMapSize,
        shadowBias: -0.0004,
        lightDirection: this.skyRig.state.sunDir.clone().negate(),
        lightIntensity: this.skyRig.state.sunI,
        lightNear: 1,
        lightFar: 1500,
        lightMargin: 250,
      });
      this.csmDirty = true;
    } else {
      sun.visible = true;
      sun.castShadow = true;
      if (sun.shadow.mapSize.x !== q.shadowMapSize) {
        sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
      const d = q.shadowFar;
      const sc = sun.shadow.camera;
      sc.left = -d;
      sc.right = d;
      sc.top = d;
      sc.bottom = -d;
      sc.near = 10;
      sc.far = 520;
      sc.updateProjectionMatrix();
      sun.shadow.normalBias = Math.max(0.1, ((2 * d) / q.shadowMapSize) * 1.5);
    }
  }

  private teardownCsm(): void {
    const csm = this.csm;
    if (!csm) return;
    for (const m of this.csmApplied) {
      if (m.defines) {
        delete m.defines.USE_CSM;
        delete m.defines.CSM_CASCADES;
        delete m.defines.CSM_FADE;
      }
      m.onBeforeCompile = this.customCompile.get(m) ?? (() => undefined);
      m.needsUpdate = true;
    }
    this.csmApplied.clear();
    csm.shaders.clear();
    for (const l of csm.lights) l.shadow.dispose();
    csm.remove();
    this.csm = null;
  }

  private applyCsm(m: THREE.Material): void {
    const csm = this.csm;
    if (!csm) return;
    csm.setupMaterial(m);
    const csmFn = m.onBeforeCompile;
    const custom = this.customCompile.get(m);
    if (custom) {
      m.onBeforeCompile = (shader, renderer) => {
        custom(shader);
        csmFn.call(m, shader, renderer);
      };
    }
    m.needsUpdate = true;
    this.csmApplied.add(m);
  }

  /** Every lit material in the scene (incl. combat-layer ones) must carry the CSM shader patch. */
  private syncCsmMaterials(): void {
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial && !this.csmApplied.has(m)) {
          this.applyCsm(m);
        }
      }
    });
  }

  private forgetMaterials(mat: THREE.Material | THREE.Material[]): void {
    const list = Array.isArray(mat) ? mat : [mat];
    for (const m of list) {
      this.csmApplied.delete(m);
      this.csm?.shaders.delete(m);
    }
  }

  private fixCascadeBias(): void {
    const csm = this.csm;
    if (!csm) return;
    for (const l of csm.lights) {
      const w = l.shadow.camera.right - l.shadow.camera.left;
      l.shadow.normalBias = Math.max(0.05, (w / csm.shadowMapSize) * 1.6);
    }
  }

  private renderFrame(cam: THREE.Camera, dt: number): void {
    const d = clamp(dt, 0, 0.1);
    this.lastCam = cam;
    this.elapsed += d;
    windUniforms.uWindTime.value = this.elapsed;
    waterUniforms.uWTime.value = this.elapsed;

    if (this.skyRig.update(d)) this.applyAtmosphere();
    const env = this.skyRig.environment;
    if (env !== this.scene.environment) this.scene.environment = env;

    if (this.csm) {
      this.syncCsmMaterials();
      if (this.csm.camera !== cam) {
        this.csm.camera = cam;
        this.csmDirty = true;
      }
      if (this.csmDirty) {
        this.csm.updateFrustums();
        this.fixCascadeBias();
        this.csmDirty = false;
      }
      cam.updateWorldMatrix(true, false);
      this.csm.update();
    } else {
      const dp = this.droneRoot.position;
      this.sunLight.target.position.copy(dp);
      this.sunLight.target.updateMatrixWorld();
      this.sunLight.position.copy(dp).addScaledVector(this.skyRig.state.sunDir, 220);
    }

    if (this.postFx) {
      if (this.postCamera !== cam) {
        this.postFx.setCamera(cam);
        this.postCamera = cam;
      }
      this.postFx.render(d);
    } else {
      this.renderer.render(this.scene, cam);
    }
  }

  /** Hooks for the combat layer / HUD projection (additive, no behaviour change). */
  getThreeScene(): THREE.Scene {
    return this.scene;
  }

  getActiveCamera(): THREE.Camera {
    if (this.titleCinematic) return this.titleCamera;
    if (this.cameraMode === 'chase') return this.chaseCamera;
    if (this.cameraMode === 'map') return this.mapCamera;
    return this.fpvCamera;
  }

  getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  getInterpolatedState(): Float64Array | null {
    if (!this.hasState) return null;

    const now = performance.now();
    const span = Math.max(4, this.snapshotIntervalMs);
    const alpha = clamp((now - this.currRecvMs) / span, 0, 1);

    for (let i = 0; i < STATE_LEN; i++) {
      const a = this.prevState[i];
      const b = this.currState[i];
      this.interpState[i] = a + (b - a) * alpha;
    }

    // Spherical linear interpolation for quaternion (indices 4..7)
    this.tmpQuatA.set(
      this.prevState[STATE_IDX.QX],
      this.prevState[STATE_IDX.QY],
      this.prevState[STATE_IDX.QZ],
      this.prevState[STATE_IDX.QW],
    ).normalize();
    this.tmpQuatB.set(
      this.currState[STATE_IDX.QX],
      this.currState[STATE_IDX.QY],
      this.currState[STATE_IDX.QZ],
      this.currState[STATE_IDX.QW],
    ).normalize();
    this.tmpQuatA.slerp(this.tmpQuatB, alpha);

    this.interpState[STATE_IDX.QW] = this.tmpQuatA.w;
    this.interpState[STATE_IDX.QX] = this.tmpQuatA.x;
    this.interpState[STATE_IDX.QY] = this.tmpQuatA.y;
    this.interpState[STATE_IDX.QZ] = this.tmpQuatA.z;

    // Discrete flags come from latest snapshot
    this.interpState[STATE_IDX.CRASHED] = this.currState[STATE_IDX.CRASHED];
    this.interpState[STATE_IDX.GROUNDED] = this.currState[STATE_IDX.GROUNDED];

    return this.interpState;
  }

  private renderTitleCinematic(frameDt: number): void {
    const dt = Math.min(0.05, Math.max(0.001, frameDt));
    this.titleTime += dt;
    const t = this.titleTime;

    const pathPos = (timeSec: number) => {
      const sx = Math.sin(timeSec * 0.11) * 140 + Math.cos(timeSec * 0.065) * 45;
      const sy = Math.cos(timeSec * 0.085) * 140 + Math.sin(timeSec * 0.055) * 45;
      const gh = this.terrainGrid ? sampleMeshHeight(this.terrainGrid, sx, sy) : 0;
      const sz = gh + 28 + Math.sin(timeSec * 0.48) * 3.2;
      return { sx, sy, sz };
    };

    const p0 = pathPos(t);
    const p1 = pathPos(t + 0.08);
    const p2 = pathPos(t + 0.16);

    simPosToThree(p0.sx, p0.sy, p0.sz, this.tmpPos);
    this.droneRoot.position.copy(this.tmpPos);

    // Heading along horizontal path velocity in Three space (+X east, -Z north)
    const vx = p1.sx - p0.sx;
    const vz = -(p1.sy - p0.sy);
    const vx2 = p2.sx - p1.sx;
    const vz2 = -(p2.sy - p1.sy);

    const yaw1 = Math.atan2(-vx, -vz);
    const yaw2 = Math.atan2(-vx2, -vz2);
    let dYaw = yaw2 - yaw1;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;

    const bankRoll = clamp(-dYaw * 9.0, -0.34, 0.34);
    const pitchTilt = -0.18 + Math.sin(t * 0.7) * 0.04;
    this.titleEuler.set(pitchTilt, yaw1, bankRoll, 'YXZ');
    this.droneRoot.quaternion.setFromEuler(this.titleEuler);

    for (let i = 0; i < 4; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      this.rotors[i].rotation.y += dir * 950 * dt * 0.25;
    }

    // Slow orbiting chase-flythrough camera keeping the drifting drone framed slightly right-of-center
    const fwdLen = Math.hypot(vx, vz) || 1;
    const fx = vx / fwdLen;
    const fz = vz / fwdLen;
    const rx = -fz;
    const rz = fx;
    const orbitDrift = Math.sin(t * 0.17) * 2.2;

    const camX = this.tmpPos.x - fx * 6.8 + rx * (2.6 + orbitDrift);
    const camZ = this.tmpPos.z - fz * 6.8 + rz * (2.6 + orbitDrift);
    const camGround = this.terrainGrid
      ? sampleMeshHeight(this.terrainGrid, camX, -camZ)
      : 0;
    const camY = Math.max(this.tmpPos.y + 2.1 + Math.cos(t * 0.23) * 0.9, camGround + 6.0);

    this.titleCamera.position.set(camX, camY, camZ);
    this.titleCamera.lookAt(
      this.tmpPos.x + fx * 14 - rx * 1.4,
      this.tmpPos.y - 1.2,
      this.tmpPos.z + fz * 14 - rz * 1.4,
    );

    if (this.beaconMesh) this.beaconMesh.visible = false;
    if (this.objectivePadRing) this.objectivePadRing.visible = false;
    if (this.mapSearchCircleMesh) this.mapSearchCircleMesh.visible = false;
    if (this.mapSearchBorderMesh) this.mapSearchBorderMesh.visible = false;

    this.renderFrame(this.titleCamera, dt);
  }

  render(frameDt: number): Float64Array | null {
    if (this.titleCinematic) {
      this.renderTitleCinematic(frameDt);
      return null;
    }

    const st = this.getInterpolatedState();
    if (!st) {
      this.renderFrame(this.chaseCamera, frameDt);
      return null;
    }

    const dz = this.terrainGrid
      ? Math.max(st[STATE_IDX.Z], this.groundAt(st[STATE_IDX.X], st[STATE_IDX.Y]) + LEG_DROP)
      : st[STATE_IDX.Z];
    simPosToThree(st[STATE_IDX.X], st[STATE_IDX.Y], dz, this.tmpPos);
    this.droneRoot.position.copy(this.tmpPos);
    this.updateBorderWalls(st[STATE_IDX.X], st[STATE_IDX.Y]);
    simQuatToThreeMesh(
      st[STATE_IDX.QW],
      st[STATE_IDX.QX],
      st[STATE_IDX.QY],
      st[STATE_IDX.QZ],
      this.droneRoot.quaternion,
    );

    // Spin visual rotors based on w1..w4
    for (let i = 0; i < 4; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const omega = st[STATE_IDX.W1 + i] || 0;
      this.rotors[i].rotation.y += dir * omega * frameDt * 0.25;
    }

    // Status LED colour
    if (st[STATE_IDX.CRASHED] > 0.5) {
      this.statusLedMat.color.setHex(0xe74c3c);
    } else if (st[STATE_IDX.BATTERY_PCT] < 20) {
      this.statusLedMat.color.setHex(0xf39c12);
    } else {
      this.statusLedMat.color.setHex(0x2ecc71);
    }

    // Speed-scaled FPV FOV
    const speed = Math.hypot(st[STATE_IDX.VX], st[STATE_IDX.VY], st[STATE_IDX.VZ]);
    const fovBoost = this.speedFovEnabled ? Math.min(this.speedFovMaxDeg, speed * 0.45) : 0;
    const targetFov = clamp(this.baseFovDeg + fovBoost, 60, 145);
    this.currentFovDeg += (targetFov - this.currentFovDeg) * (1 - Math.exp(-frameDt * 8));
    if (Math.abs(this.fpvCamera.fov - this.currentFovDeg) > 0.05) {
      this.fpvCamera.fov = this.currentFovDeg;
      this.fpvCamera.updateProjectionMatrix();
      this.csmDirty = true;
    }

    // Update Chase camera (spring-damped behind horizontal forward)
    this.tmpFwd.set(0, 0, -1).applyQuaternion(this.droneRoot.quaternion);
    this.tmpFwd.y = 0;
    if (this.tmpFwd.lengthSq() < 1e-4) {
      this.tmpFwd.set(0, 0, -1);
    } else {
      this.tmpFwd.normalize();
    }

    this.tmpDesiredChase
      .copy(this.tmpPos)
      .addScaledVector(this.tmpFwd, -4.6)
      .add(new THREE.Vector3(0, 1.9, 0));
    // Prevent chase camera from clipping below terrain
    const groundBelowCam = this.terrainGrid
      ? sampleMeshHeight(this.terrainGrid, this.tmpDesiredChase.x, -this.tmpDesiredChase.z)
      : 0;
    this.tmpDesiredChase.y = Math.max(this.tmpDesiredChase.y, groundBelowCam + 1.1);

    this.tmpDesiredLook.copy(this.tmpPos).addScaledVector(this.tmpFwd, 4.0);

    if (!this.chaseInitialized) {
      this.chasePos.copy(this.tmpDesiredChase);
      this.chaseLook.copy(this.tmpDesiredLook);
      this.chaseVel.set(0, 0, 0);
      this.chaseInitialized = true;
    } else {
      // Critically damped spring: stiffness = k, damping = 2*sqrt(k)
      const dt = Math.min(0.05, Math.max(0.001, frameDt));
      const stiffness = 64;
      const damping = 16;
      const ax = (this.tmpDesiredChase.x - this.chasePos.x) * stiffness - this.chaseVel.x * damping;
      const ay = (this.tmpDesiredChase.y - this.chasePos.y) * stiffness - this.chaseVel.y * damping;
      const az = (this.tmpDesiredChase.z - this.chasePos.z) * stiffness - this.chaseVel.z * damping;
      this.chaseVel.x += ax * dt;
      this.chaseVel.y += ay * dt;
      this.chaseVel.z += az * dt;
      this.chasePos.addScaledVector(this.chaseVel, dt);
      this.chaseLook.lerp(this.tmpDesiredLook, 1 - Math.exp(-dt * 12));
    }

    this.chaseCamera.position.copy(this.chasePos);
    this.chaseCamera.lookAt(this.chaseLook);

    // Update Top-down map camera
    this.mapCamera.position.set(this.tmpPos.x, this.tmpPos.y + 220, this.tmpPos.z);
    this.mapCamera.lookAt(this.tmpPos.x, this.tmpPos.y, this.tmpPos.z);

    // Update 60m landing beacon & map-mode search circle visibility
    const isMapView = this.cameraMode === 'map';
    if (this.activePad) {
      const distToPad = Math.hypot(
        st[STATE_IDX.X] - this.activePad.x,
        st[STATE_IDX.Y] - this.activePad.y,
      );
      if (this.beaconMesh) {
        this.beaconMesh.visible = !isMapView && distToPad <= 60;
        if (this.beaconMesh.visible) {
          const pulse = 0.16 + 0.1 * (0.5 + 0.5 * Math.sin(performance.now() * 0.005));
          (this.beaconMesh.material as THREE.MeshBasicMaterial).opacity = pulse;
        }
      }
      if (this.objectivePadRing) {
        this.objectivePadRing.visible = !isMapView;
      }
    } else {
      if (this.beaconMesh) this.beaconMesh.visible = false;
      if (this.objectivePadRing) this.objectivePadRing.visible = false;
    }

    const showMapCircle = Boolean(
      isMapView && this.currentTargetZone && this.currentTargetZone.showCircle,
    );
    if (this.mapSearchCircleMesh && this.mapSearchBorderMesh) {
      this.mapSearchCircleMesh.visible = showMapCircle;
      this.mapSearchBorderMesh.visible = showMapCircle;
      if (showMapCircle) {
        const pulse = 0.1 + 0.08 * (0.5 + 0.5 * Math.sin(performance.now() * 0.004));
        (this.mapSearchCircleMesh.material as THREE.MeshBasicMaterial).opacity = pulse;
      }
    }

    let activeCam: THREE.Camera = this.fpvCamera;
    if (this.cameraMode === 'chase') {
      activeCam = this.chaseCamera;
    } else if (this.cameraMode === 'map') {
      activeCam = this.mapCamera;
    }

    this.renderFrame(activeCam, frameDt);
    return st;
  }
}
