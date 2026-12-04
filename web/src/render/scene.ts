import * as THREE from 'three';
import {
  parseObstacles,
  parseTerrainGrid,
  sampleTerrainHeight,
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

const SKY_COLOR = 0x9db4c8;
const FOG_DENSITY = 0.00145;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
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

    window.addEventListener('resize', this.handleResize);
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.clearWorldGroup();
    this.clearMissionGroup();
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
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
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
    const armLen = 0.26;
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

    // FPV camera mount slightly forward of nose so fuselage does not block center view
    this.fpvMount.position.set(0, 0.05, -0.15);
    this.fpvMount.rotation.x = THREE.MathUtils.degToRad(this.uptiltDeg);
    this.fpvMount.add(this.fpvCamera);
    this.droneRoot.add(this.fpvMount);

    this.scene.add(this.droneRoot);
  }

  private clearWorldGroup(): void {
    while (this.worldGroup.children.length > 0) {
      const child = this.worldGroup.children[0];
      this.worldGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.InstancedMesh) {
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
        ? sampleTerrainHeight(this.terrainGrid, activePad.x, activePad.y)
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
        ? sampleTerrainHeight(this.terrainGrid, zone.x, zone.y)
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
    const padGeo = new THREE.CylinderGeometry(4.2, 4.6, 0.14, 24);
    const padMat = new THREE.MeshStandardMaterial({
      color: isLaunch ? 0x2e363f : 0x39434d,
      roughness: 0.85,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    simPosToThree(xSim, ySim, padHeight + 0.07, pad.position);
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
    simPosToThree(xSim, ySim, padHeight + 0.15, ring.position);
    this.worldGroup.add(ring);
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
      const geo = new THREE.PlaneGeometry(size_m, size_m, n - 1, n - 1);
      geo.rotateX(-Math.PI / 2);

      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(posAttr.count * 3);
      const half = size_m * 0.5;
      const c = new THREE.Color();

      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vz = posAttr.getZ(i);
        const xSim = vx;
        const ySim = -vz;
        const col = clamp(Math.round(((vx + half) / size_m) * (n - 1)), 0, n - 1);
        const row = clamp(Math.round(((-vz + half) / size_m) * (n - 1)), 0, n - 1);
        const h = heights[row * n + col] ?? 0;
        posAttr.setY(i, h);

        // Elevation + landmark-based terrain shading
        const t = clamp((h + 18) / 42, 0, 1);
        c.setRGB(0.22 + t * 0.16, 0.31 + t * 0.14, 0.21 + t * 0.12);

        if (meta) {
          const dLake = Math.hypot(xSim - meta.lake.x, ySim - meta.lake.y);
          if (dLake < meta.lake.radius + 14 && h <= meta.lake.waterLevelZ + 1.4) {
            // Sandy / muddy shoreline & lakebed
            c.setRGB(0.36, 0.34, 0.26);
          } else {
            const dTown = Math.hypot(xSim - meta.town.x, ySim - meta.town.y);
            if (dTown < meta.town.radius + 6) {
              c.setRGB(0.29, 0.31, 0.31);
            }
          }
        }

        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.94,
        metalness: 0.02,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      this.worldGroup.add(mesh);

      // Launch pad at origin + contract pad discs
      this.addPadDisc(0, 0, sampleTerrainHeight(grid, 0, 0), true);
      if (meta) {
        for (const pad of meta.pads) {
          this.addPadDisc(pad.x, pad.y, sampleTerrainHeight(grid, pad.x, pad.y), false);
        }

        // Lake water plane at lake level
        const waterGeo = new THREE.CircleGeometry(meta.lake.radius + 16, 40);
        waterGeo.rotateX(-Math.PI / 2);
        const waterMat = new THREE.MeshStandardMaterial({
          color: 0x1b5e7a,
          roughness: 0.14,
          metalness: 0.38,
          transparent: true,
          opacity: 0.82,
        });
        const waterMesh = new THREE.Mesh(waterGeo, waterMat);
        simPosToThree(meta.lake.x, meta.lake.y, meta.lake.waterLevelZ, waterMesh.position);
        waterMesh.receiveShadow = true;
        this.worldGroup.add(waterMesh);
      }
    }

    const { trees, boxes, rocks } = parseObstacles(obstaclesJson, this.terrainGrid);

    if (trees.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(1, 1.15, 1, 7);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4e392a, roughness: 0.95 });
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
      trunkInst.castShadow = true;
      trunkInst.receiveShadow = true;

      const canopyGeo = new THREE.ConeGeometry(1, 1, 8);
      const canopyMat = new THREE.MeshStandardMaterial({ color: 0x26482b, roughness: 0.88 });
      const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, trees.length);
      canopyInst.castShadow = true;
      canopyInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < trees.length; i++) {
        const tr = trees[i];
        simPosToThree(tr.x, tr.y, tr.z + tr.trunkHeight * 0.5, dummy.position);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(tr.trunkRadius, tr.trunkHeight, tr.trunkRadius);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);

        simPosToThree(
          tr.x,
          tr.y,
          tr.z + tr.trunkHeight + tr.canopyHeight * 0.42,
          dummy.position,
        );
        dummy.scale.set(tr.canopyRadius, tr.canopyHeight, tr.canopyRadius);
        dummy.updateMatrix();
        canopyInst.setMatrixAt(i, dummy.matrix);
      }

      trunkInst.instanceMatrix.needsUpdate = true;
      canopyInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(trunkInst, canopyInst);
    }

    if (boxes.length > 0) {
      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      const boxMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.82,
        metalness: 0.12,
      });
      const boxInst = new THREE.InstancedMesh(boxGeo, boxMat, boxes.length);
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
      const rockGeo = new THREE.CylinderGeometry(0.88, 1.0, 1, 10);
      const rockMat = new THREE.MeshStandardMaterial({
        color: 0x6b6f73,
        roughness: 0.92,
        metalness: 0.05,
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

  setTimeOfDay(tod: TimeOfDay): void {
    if (tod === 'dawn') {
      const sky = 0xd29c82;
      (this.scene.background as THREE.Color).setHex(sky);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.setHex(sky);
      }
      this.hemiLight.color.setHex(0xf3cbb0);
      this.hemiLight.groundColor.setHex(0x2d3238);
      this.hemiLight.intensity = 0.65;
      this.sunLight.color.setHex(0xffb570);
      this.sunLight.intensity = 1.35;
      this.sunLight.position.set(230, 88, -165);
      this.renderer.toneMappingExposure = 1.0;
    } else if (tod === 'dusk') {
      const sky = 0x4b5f75;
      (this.scene.background as THREE.Color).setHex(sky);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.setHex(sky);
      }
      this.hemiLight.color.setHex(0x8da6c0);
      this.hemiLight.groundColor.setHex(0x1f242c);
      this.hemiLight.intensity = 0.56;
      this.sunLight.color.setHex(0xff9252);
      this.sunLight.intensity = 1.15;
      this.sunLight.position.set(-235, 68, 155);
      this.renderer.toneMappingExposure = 0.96;
    } else {
      (this.scene.background as THREE.Color).setHex(SKY_COLOR);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.setHex(SKY_COLOR);
      }
      this.hemiLight.color.setHex(0xd9e8f5);
      this.hemiLight.groundColor.setHex(0x3b4236);
      this.hemiLight.intensity = 0.75;
      this.sunLight.color.setHex(0xfff4e0);
      this.sunLight.intensity = 1.55;
      this.sunLight.position.set(160, 260, 140);
      this.renderer.toneMappingExposure = 1.05;
    }
  }

  setGraphicsSettings(pixelRatioCap: number, fogDistanceM: number, _preset: GraphicsPreset): void {
    const cap = clamp(pixelRatioCap, 0.75, 2.5);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = 1 / clamp(fogDistanceM, 250, 2000);
    }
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
      const gh = this.terrainGrid ? sampleTerrainHeight(this.terrainGrid, sx, sy) : 0;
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
      ? sampleTerrainHeight(this.terrainGrid, camX, -camZ)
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

    this.renderer.render(this.scene, this.titleCamera);
  }

  render(frameDt: number): Float64Array | null {
    if (this.titleCinematic) {
      this.renderTitleCinematic(frameDt);
      return null;
    }

    const st = this.getInterpolatedState();
    if (!st) {
      this.renderer.render(this.scene, this.chaseCamera);
      return null;
    }

    simPosToThree(st[STATE_IDX.X], st[STATE_IDX.Y], st[STATE_IDX.Z], this.tmpPos);
    this.droneRoot.position.copy(this.tmpPos);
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
      ? sampleTerrainHeight(this.terrainGrid, this.tmpDesiredChase.x, -this.tmpDesiredChase.z)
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

    this.renderer.render(this.scene, activeCam);
    return st;
  }
}
