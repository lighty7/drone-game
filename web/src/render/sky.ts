import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { TimeOfDay } from '../sim/protocol';

/** One time-of-day key. Colours are sRGB hex; everything else is a plain scalar so it can be lerped. */
interface TodKey {
  elev: number; // sun elevation, degrees
  azim: number; // sun azimuth, degrees (atan2(x, z) in three space)
  sunColor: number;
  sunI: number;
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  fog: number; // display-space horizon colour (fog is applied after tone mapping)
  exposure: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  envI: number;
  windows: number; // emissive window strength 0..1
}

const KEYS: Record<TimeOfDay, TodKey> = {
  midday: {
    elev: 55, azim: 49, sunColor: 0xfff1dc, sunI: 2.9, hemiSky: 0xcfe0f0, hemiGround: 0x3b4236,
    hemiI: 0.3, fog: 0xb4c8d9, exposure: 0.62, turbidity: 2.5, rayleigh: 2.0, mie: 0.004,
    mieG: 0.8, envI: 1.5, windows: 0,
  },
  dawn: {
    elev: 12, azim: 126, sunColor: 0xffb070, sunI: 2.5, hemiSky: 0xf0c7b0, hemiGround: 0x2d3238,
    hemiI: 0.26, fog: 0xd5a58b, exposure: 0.56, turbidity: 7, rayleigh: 2.2, mie: 0.01,
    mieG: 0.85, envI: 1.3, windows: 0.4,
  },
  dusk: {
    elev: 6, azim: -57, sunColor: 0xff8f4a, sunI: 2.1, hemiSky: 0x8da6c0, hemiGround: 0x1f242c,
    hemiI: 0.24, fog: 0x8c8294, exposure: 0.52, turbidity: 9, rayleigh: 2.8, mie: 0.012,
    mieG: 0.85, envI: 1.2, windows: 1,
  },
};

const NUM_KEYS = [
  'elev', 'azim', 'sunI', 'hemiI', 'exposure', 'turbidity', 'rayleigh', 'mie', 'mieG', 'envI', 'windows',
] as const;
const COL_KEYS = ['sunColor', 'hemiSky', 'hemiGround', 'fog'] as const;

export interface AtmosphereState {
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunI: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiI: number;
  fog: THREE.Color;
  exposure: number;
  envI: number;
  windows: number;
}

/**
 * Atmospheric sky (three Sky.js) + PMREM image-based lighting generated from that same sky.
 * Time-of-day changes ease smoothly instead of swapping hex values.
 */
export class SkyRig {
  readonly mesh: Sky;
  readonly state: AtmosphereState = {
    sunDir: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(),
    sunI: 1,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiI: 0.3,
    fog: new THREE.Color(),
    exposure: 0.6,
    envI: 1,
    windows: 0,
  };

  private readonly cur: Record<string, number> = {};
  private readonly curCol: Record<string, THREE.Color> = {};
  private target: TodKey = KEYS.midday;
  private readonly envScene = new THREE.Scene();
  private readonly envSky: Sky;
  private readonly pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envAge = 1e9;
  private envDirty = true;
  private settled = false;
  private readonly tmpCol = new THREE.Color();

  constructor(renderer: THREE.WebGLRenderer) {
    this.mesh = new Sky();
    this.mesh.scale.setScalar(450000);
    this.mesh.frustumCulled = false;

    this.envSky = new Sky();
    this.envSky.scale.setScalar(450000);
    this.envScene.add(this.envSky);
    // Dim ground so the lower half of the environment is not black.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(190, 190),
      new THREE.MeshBasicMaterial({ color: 0x1c2218, toneMapped: false }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -3;
    this.envScene.add(ground);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    for (const k of NUM_KEYS) this.cur[k] = KEYS.midday[k];
    for (const k of COL_KEYS) this.curCol[k] = new THREE.Color(KEYS.midday[k]);
    this.apply();
  }

  /** Set the time-of-day target; `snap` jumps instantly (first load / title). */
  setTarget(tod: TimeOfDay, snap: boolean): void {
    this.target = KEYS[tod] ?? KEYS.midday;
    this.settled = false;
    if (snap) {
      for (const k of NUM_KEYS) this.cur[k] = this.target[k];
      for (const k of COL_KEYS) this.curCol[k].set(this.target[k]);
      this.apply();
      this.envDirty = true;
      this.settled = true;
    }
  }

  /** Advance the blend; returns true when atmosphere values changed this frame. */
  update(dt: number): boolean {
    this.envAge += dt;
    let changed = false;
    if (!this.settled) {
      const a = 1 - Math.exp(-Math.min(0.1, dt) * 1.4);
      let maxDelta = 0;
      for (const k of NUM_KEYS) {
        const d = this.target[k] - this.cur[k];
        this.cur[k] += d * a;
        maxDelta = Math.max(maxDelta, Math.abs(d) / (k === 'elev' || k === 'azim' ? 1 : 0.05));
      }
      for (const k of COL_KEYS) {
        this.tmpCol.set(this.target[k]);
        this.curCol[k].lerp(this.tmpCol, a);
      }
      this.apply();
      changed = true;
      this.envDirty = true;
      if (maxDelta < 0.02) {
        for (const k of NUM_KEYS) this.cur[k] = this.target[k];
        for (const k of COL_KEYS) this.curCol[k].set(this.target[k]);
        this.apply();
        this.settled = true;
      }
    }
    if (this.envDirty && (this.settled || this.envAge > 0.45)) this.rebuildEnv();
    return changed;
  }

  get environment(): THREE.Texture | null {
    return this.envRT ? this.envRT.texture : null;
  }

  private apply(): void {
    const c = this.cur;
    const e = THREE.MathUtils.degToRad(c.elev);
    const a = THREE.MathUtils.degToRad(c.azim);
    const s = this.state;
    s.sunDir.set(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)).normalize();
    s.sunColor.copy(this.curCol.sunColor);
    s.hemiSky.copy(this.curCol.hemiSky);
    s.hemiGround.copy(this.curCol.hemiGround);
    s.fog.copy(this.curCol.fog);
    s.sunI = c.sunI;
    s.hemiI = c.hemiI;
    s.exposure = c.exposure;
    s.envI = c.envI;
    s.windows = c.windows;
    for (const sky of [this.mesh, this.envSky]) {
      const u = sky.material.uniforms;
      u.turbidity.value = c.turbidity;
      u.rayleigh.value = c.rayleigh;
      u.mieCoefficient.value = c.mie;
      u.mieDirectionalG.value = c.mieG;
      u.sunPosition.value.copy(s.sunDir);
    }
  }

  private rebuildEnv(): void {
    const prev = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
    if (prev) prev.dispose();
    this.envDirty = false;
    this.envAge = 0;
  }

  dispose(): void {
    this.envRT?.dispose();
    this.pmrem.dispose();
  }
}
