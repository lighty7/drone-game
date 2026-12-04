import * as THREE from 'three';
import {
  parseObstacles,
  parseTerrainGrid,
  sampleTerrainHeight,
  type TerrainGrid,
} from '../sim/obstacles';
import { STATE_IDX, STATE_LEN, type CameraMode } from '../sim/protocol';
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
  private cameraMode: CameraMode = 'fpv';

  private baseFovDeg = 95;
  private currentFovDeg = 95;
  private uptiltDeg = 25;

  private readonly worldGroup = new THREE.Group();
  private terrainGrid: TerrainGrid | null = null;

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
    this.fpvCamera = new THREE.PerspectiveCamera(this.baseFovDeg, aspect, 0.08, 1400);
    this.chaseCamera = new THREE.PerspectiveCamera(72, aspect, 0.15, 1400);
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
    this.buildFlatFallbackTerrain();

    window.addEventListener('resize', this.handleResize);
  }

  dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.clearWorldGroup();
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

    const orthoHalf = 95;
    this.mapCamera.left = -orthoHalf * aspect;
    this.mapCamera.right = orthoHalf * aspect;
    this.mapCamera.top = orthoHalf;
    this.mapCamera.bottom = -orthoHalf;
    this.mapCamera.updateProjectionMatrix();
  };

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0xd9e8f5, 0x3b4236, 0.75);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4e0, 1.55);
    sun.position.set(160, 260, 140);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 700;
    const d = 240;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);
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
    this.addLaunchPadMarker(0);
  }

  private addLaunchPadMarker(padHeight: number): void {
    const padGeo = new THREE.CylinderGeometry(4.5, 4.8, 0.14, 24);
    const padMat = new THREE.MeshStandardMaterial({ color: 0x2e363f, roughness: 0.85 });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(0, padHeight + 0.07, 0);
    pad.receiveShadow = true;
    this.worldGroup.add(pad);

    const ringGeo = new THREE.RingGeometry(2.8, 3.2, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xf0a500 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, padHeight + 0.15, 0);
    this.worldGroup.add(ring);
  }

  loadWorld(terrainJson: string, obstaclesJson: string): void {
    this.clearWorldGroup();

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
        // vx = x_sim, -vz = y_sim
        const col = clamp(Math.round(((vx + half) / size_m) * (n - 1)), 0, n - 1);
        const row = clamp(Math.round(((-vz + half) / size_m) * (n - 1)), 0, n - 1);
        const h = heights[row * n + col] ?? 0;
        posAttr.setY(i, h);

        // Elevation-based muted terrain shading
        const t = clamp((h + 18) / 42, 0, 1);
        c.setRGB(0.22 + t * 0.16, 0.31 + t * 0.14, 0.21 + t * 0.12);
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
      this.addLaunchPadMarker(sampleTerrainHeight(grid, 0, 0));
    }

    const { trees, boxes } = parseObstacles(obstaclesJson, this.terrainGrid);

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
        color: 0x6f7882,
        roughness: 0.82,
        metalness: 0.12,
      });
      const boxInst = new THREE.InstancedMesh(boxGeo, boxMat, boxes.length);
      boxInst.castShadow = true;
      boxInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        simPosToThree(b.x, b.y, b.z + b.sz * 0.5, dummy.position);
        // Sim yaw around +Z_sim maps to rotation around +Y_three
        dummy.rotation.set(0, b.yaw, 0);
        // Sim (sx, sy, sz) -> Three (sx, sz, sy)
        dummy.scale.set(b.sx, b.sz, b.sy);
        dummy.updateMatrix();
        boxInst.setMatrixAt(i, dummy.matrix);
      }
      boxInst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(boxInst);
    }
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

  setCameraSettings(uptiltDeg: number, fovDeg: number): void {
    this.uptiltDeg = clamp(uptiltDeg, 0, 60);
    this.baseFovDeg = clamp(fovDeg, 60, 135);
    this.fpvMount.rotation.x = THREE.MathUtils.degToRad(this.uptiltDeg);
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

  render(frameDt: number): Float64Array | null {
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
    const targetFov = clamp(this.baseFovDeg + Math.min(18, speed * 0.45), 60, 145);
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
