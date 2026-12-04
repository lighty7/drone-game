import './styles/main.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import * as THREE from 'three';
import { InputManager } from './input/inputManager';
import { simQuatToAttitude } from './render/coords';
import { DroneScene } from './render/scene';
import { CombatLayer } from './render/combatLayer';
import {
  EMPTY_COMBAT_HUD,
  FLAG_CHARGING,
  FLAG_LOCKED,
  aimVectorFromQuat,
  killScore,
  parseEvents,
  planWave,
  type CombatHudMarker,
  type CombatHudView,
  type CombatResult,
  type Difficulty,
  type LockState,
} from './game/combat';
import {
  DEFAULT_KEYBINDS,
  DEFAULT_SETTINGS,
  KEY_ACTION_ORDER,
  STATE_IDX,
  type AppSettings,
  type CameraMode,
  type FlightMode,
  type ForestDensity,
  type GraphicsPreset,
  type HintTier,
  type KeyBindings,
  type SimBackend,
  type TargetZone,
  type TimeOfDay,
  type WorkerInMessage,
  type WorkerOutMessage,
} from './sim/protocol';
import { GameAudio } from './game/audio';
import {
  FlightMetricsTracker,
  PAD_CAPTURE_RADIUS_M,
  PAD_HOLD_REQUIRED_S,
  PAD_MAX_SPEED_MS,
  bearingDeg,
  buildTargetZone,
  generateContractsForWorld,
  getActiveObjective,
  type ContractResult,
  type ContractSpec,
  type GamePhase,
} from './game/contracts';
import {
  computeWaterLevelFromTerrain,
  generateWorld,
  type WorldMeta,
} from './game/world';
import type { MissionHudView, TelemetryView } from './hud/HudOverlay';
import { App } from './ui/App';
import type { SettingsTab } from './ui/SettingsPanel';

const APP_VERSION = '0.1.0';
const SETTINGS_STORAGE_KEY = 'fpv_delivery_settings_v1';
const CAMERA_CYCLE: CameraMode[] = ['fpv', 'chase', 'map'];

function isHintTier(v: unknown): v is HintTier {
  return v === 'off' || v === 'circle' || v === 'circle_line';
}

function isGraphicsPreset(v: unknown): v is GraphicsPreset {
  return v === 'low' || v === 'medium' || v === 'high';
}

function isForestDensity(v: unknown): v is ForestDensity {
  return v === 'sparse' || v === 'standard' || v === 'dense';
}

function isTimeOfDay(v: unknown): v is TimeOfDay {
  return v === 'dawn' || v === 'midday' || v === 'dusk';
}

function numOr(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return v < min ? min : v > max ? max : v;
}

function mergeKeybinds(raw: unknown): KeyBindings {
  const next: KeyBindings = { ...DEFAULT_KEYBINDS };
  if (!raw || typeof raw !== 'object') return next;
  const rec = raw as Record<string, unknown>;
  for (const action of KEY_ACTION_ORDER) {
    const val = rec[action];
    if (typeof val === 'string' && val.length > 0) {
      next[action] = val;
    }
  }
  return next;
}

/** Weak/mobile targets (Capacitor Android, touch-first devices) default to MEDIUM graphics. */
function platformDefaults(): AppSettings {
  const base: AppSettings = { ...DEFAULT_SETTINGS, keybinds: { ...DEFAULT_KEYBINDS } };
  try {
    const cap = (window as unknown as { Capacitor?: unknown }).Capacitor;
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    if (cap || coarse) {
      base.graphicsPreset = 'medium';
      base.pixelRatioCap = 1.5;
      base.fogDistanceM = 700;
    }
  } catch {
    // keep desktop defaults
  }
  return base;
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return platformDefaults();
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      cameraUptiltDeg: numOr(parsed.cameraUptiltDeg, DEFAULT_SETTINGS.cameraUptiltDeg, 0, 55),
      fovDeg: numOr(parsed.fovDeg, DEFAULT_SETTINGS.fovDeg, 70, 130),
      speedFovEnabled:
        typeof parsed.speedFovEnabled === 'boolean'
          ? parsed.speedFovEnabled
          : DEFAULT_SETTINGS.speedFovEnabled,
      speedFovMaxDeg: numOr(parsed.speedFovMaxDeg, DEFAULT_SETTINGS.speedFovMaxDeg, 0, 30),
      rcRate: numOr(parsed.rcRate, DEFAULT_SETTINGS.rcRate, 0.4, 2.2),
      superRate: numOr(parsed.superRate, DEFAULT_SETTINGS.superRate, 0, 0.9),
      expo: numOr(parsed.expo, DEFAULT_SETTINGS.expo, 0, 0.8),
      keyboardSmoothing: numOr(
        parsed.keyboardSmoothing,
        DEFAULT_SETTINGS.keyboardSmoothing,
        0,
        2.5,
      ),
      mode: parsed.mode === 1 || parsed.mode === 2 ? parsed.mode : 0,
      gamepadCenterHover:
        typeof parsed.gamepadCenterHover === 'boolean'
          ? parsed.gamepadCenterHover
          : DEFAULT_SETTINGS.gamepadCenterHover,
      gamepadDeadzone: numOr(parsed.gamepadDeadzone, DEFAULT_SETTINGS.gamepadDeadzone, 0, 0.3),
      gamepadExpo: numOr(parsed.gamepadExpo, DEFAULT_SETTINGS.gamepadExpo, 0, 0.9),
      keybinds: mergeKeybinds(parsed.keybinds),
      graphicsPreset: isGraphicsPreset(parsed.graphicsPreset)
        ? parsed.graphicsPreset
        : platformDefaults().graphicsPreset,
      pixelRatioCap: numOr(parsed.pixelRatioCap, platformDefaults().pixelRatioCap, 0.75, 2.5),
      fogDistanceM: numOr(parsed.fogDistanceM, platformDefaults().fogDistanceM, 300, 1600),
      masterVolume: numOr(parsed.masterVolume, DEFAULT_SETTINGS.masterVolume, 0, 1),
      effectsVolume: numOr(parsed.effectsVolume, DEFAULT_SETTINGS.effectsVolume, 0, 1),
      hintTier: isHintTier(parsed.hintTier) ? parsed.hintTier : DEFAULT_SETTINGS.hintTier,
      audioMuted:
        typeof parsed.audioMuted === 'boolean' ? parsed.audioMuted : DEFAULT_SETTINGS.audioMuted,
      minimapRotating:
        typeof parsed.minimapRotating === 'boolean'
          ? parsed.minimapRotating
          : DEFAULT_SETTINGS.minimapRotating,
      freeFlightForestDensity: isForestDensity(parsed.freeFlightForestDensity)
        ? parsed.freeFlightForestDensity
        : DEFAULT_SETTINGS.freeFlightForestDensity,
      freeFlightTimeOfDay: isTimeOfDay(parsed.freeFlightTimeOfDay)
        ? parsed.freeFlightTimeOfDay
        : DEFAULT_SETTINGS.freeFlightTimeOfDay,
      touchControls:
        parsed.touchControls === 'on' || parsed.touchControls === 'off'
          ? parsed.touchControls
          : 'auto',
      turnAssist: numOr(parsed.turnAssist, DEFAULT_SETTINGS.turnAssist, 0, 1),
      gyroEnabled:
        typeof parsed.gyroEnabled === 'boolean' ? parsed.gyroEnabled : DEFAULT_SETTINGS.gyroEnabled,
      gyroSensitivity: numOr(parsed.gyroSensitivity, DEFAULT_SETTINGS.gyroSensitivity, 0.3, 3),
      gyroDeadzone: numOr(parsed.gyroDeadzone, DEFAULT_SETTINGS.gyroDeadzone, 0, 0.3),
      gyroInvertPitch:
        typeof parsed.gyroInvertPitch === 'boolean'
          ? parsed.gyroInvertPitch
          : DEFAULT_SETTINGS.gyroInvertPitch,
      gyroSmoothing: numOr(parsed.gyroSmoothing, DEFAULT_SETTINGS.gyroSmoothing, 0, 1),
    };
  } catch {
    return platformDefaults();
  }
}

function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const INITIAL_TELEMETRY: TelemetryView = {
  x: 0,
  y: 0,
  z: 0,
  agl: 0,
  speedMs: 0,
  vSpeedMs: 0,
  headingDeg: 0,
  pitchDeg: 0,
  rollDeg: 0,
  batteryPct: 100,
  batteryWh: 55,
  powerW: 0,
  damagePct: 0,
  crashed: false,
  grounded: true,
  nearestObstacleM: 999,
  throttle: 0.5,
  lastImpactSpeed: 0,
};

function main(): void {
  const viewportEl = document.getElementById('viewport');
  const uiRootEl = document.getElementById('ui-root');
  if (!viewportEl || !uiRootEl) {
    throw new Error('Missing #viewport or #ui-root mount element');
  }

  let settings = loadSettings();
  let cameraMode: CameraMode = 'fpv';
  let backend: SimBackend = 'mock';
  let pauseOpen = false;
  let settingsOpen = false;
  let settingsInitialTab: SettingsTab = 'controls';
  let controlsGuideOpen = false;
  let creditsOpen = false;
  let freeFlightSetupOpen = false;
  let combatSetupOpen = false;
  let combatDifficulty: Difficulty = 1;
  let combatResult: CombatResult | null = null;
  let combatView: CombatHudView = EMPTY_COMBAT_HUD;

  let terrainJson = '';
  let obstaclesJson = '';
  let worldVersion = 0;
  let fogResetKey = 0;
  let targetZone: TargetZone | null = null;
  let telemetry: TelemetryView = { ...INITIAL_TELEMETRY };
  let lastThrottle = 0.5;
  let currentSeed = 1337;

  // World & contract state
  let defaultConfigJson = '';
  let worldMeta: WorldMeta | null = null;
  let worldReady = false;
  let loadedForestDensity: ForestDensity = 'standard';
  let activeGenForestDensity: ForestDensity = 'standard';
  let pendingAfterLoad: 'title' | 'board' | 'free_flight' | 'combat' = 'title';
  let loadingStage = 'Initializing simulation engine...';
  let phase: GamePhase = 'title';
  let contractBatchIndex = 0;
  let contracts: ContractSpec[] = [];
  let selectedContract: ContractSpec | null = null;
  let lastResult: ContractResult | null = null;
  let payloadLoaded = false;
  let prevImpactSpeed = 0;
  let awaitingReset = false;
  let borderOutsideSec = 0;
  const BORDER_FAIL_SEC = 5;
  let testCtrl: { throttle: number; roll: number; pitch: number; yaw: number } | null = null;

  const tracker = new FlightMetricsTracker();
  const audio = new GameAudio();
  audio.setMuted(settings.audioMuted);
  audio.setVolumes(settings.masterVolume, settings.effectsVolume);
  audio.setMenuAmbientActive(true);

  const scene = new DroneScene(viewportEl);
  const combatLayer = new CombatLayer(scene.getThreeScene());
  scene.setCameraMode(cameraMode);
  scene.setCameraSettings(
    settings.cameraUptiltDeg,
    settings.fovDeg,
    settings.speedFovEnabled,
    settings.speedFovMaxDeg,
  );
  scene.setGraphicsSettings(
    settings.pixelRatioCap,
    settings.fogDistanceM,
    settings.graphicsPreset,
  );
  scene.setTitleCinematic(true);

  const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), {
    type: 'module',
  });

  const postWorker = (msg: WorkerInMessage) => worker.postMessage(msg);
  const reactRoot = ReactDOM.createRoot(uiRootEl);

  // ---- Combat mode state ----
  let cKills = 0;
  let cHunterKills = 0;
  let cCourierKills = 0;
  let cScore = 0;
  let cWave = 0;
  let cTimeSec = 0;
  let cWaveActive = false;
  let cPendingSpawn = false;
  let cSinceSpawnSec = 0;
  let cNextWaveSec = 0;
  let cBannerSec = 0;
  let cLock: number[] = [0, 0, 0];
  let cWeapon: number[] = [0, 0, 8, 12, 0];
  let cHitFlash = 0;
  let cHitMarker = 0;
  let cWarnSec = 0;
  let cWarnEnemy = 0;
  let cBeepSec = 0;
  let cGunSoundSec = 0;
  let cLastHitMs = -1e9;
  let cLastLockState = 0;
  const cAim: [number, number, number] = [1, 0, 0];
  let cHaveAim = false;
  const projV = new THREE.Vector3();
  const projCs = new THREE.Vector3();

  const resetCombatState = () => {
    cKills = 0;
    cHunterKills = 0;
    cCourierKills = 0;
    cScore = 0;
    cWave = 0;
    cTimeSec = 0;
    cWaveActive = false;
    cPendingSpawn = true;
    cSinceSpawnSec = 0;
    cNextWaveSec = 0;
    cBannerSec = 0;
    cLock = [0, 0, 0];
    cWeapon = [0, 0, 8, 12, 0];
    cHitFlash = 0;
    cHitMarker = 0;
    cWarnSec = 0;
    cWarnEnemy = 0;
    cBeepSec = 0;
    cLastLockState = 0;
    cHaveAim = false;
    combatView = EMPTY_COMBAT_HUD;
  };

  const cleanupCombat = () => {
    if (phase !== 'combat' && phase !== 'combat_over' && !combatView.active) return;
    combatLayer.clear();
    postWorker({ type: 'clear_enemies' });
    combatView = EMPTY_COMBAT_HUD;
    combatResult = null;
    cPendingSpawn = false;
    cWaveActive = false;
  };

  const fireMissileNow = () => {
    if (phase !== 'combat' || !cHaveAim) return;
    if (cWeapon[2] < 1 || cWeapon[4] > 0.02) return;
    postWorker({ type: 'fire_missile', x: cAim[0], y: cAim[1], z: cAim[2] });
    audio.playMissileLaunch();
  };

  const fireFlareNow = () => {
    if (phase !== 'combat') return;
    if (cWeapon[3] < 1) return;
    postWorker({ type: 'fire_flare' });
    audio.playFlareLaunch();
  };

  const finishCombat = (reason: string) => {
    if (phase !== 'combat') return;
    combatResult = {
      difficulty: combatDifficulty,
      kills: cKills,
      hunterKills: cHunterKills,
      courierKills: cCourierKills,
      score: cScore,
      wave: Math.max(1, cWave),
      timeSec: cTimeSec,
      reason,
      seed: currentSeed,
    };
    phase = 'combat_over';
    pauseOpen = false;
    audio.update(0, false, 999);
    syncPause();
    renderUi();
  };

  const handleCombatEvents = (events: ReturnType<typeof parseEvents>) => {
    const scoring = phase === 'combat';
    for (const ev of events) {
      switch (ev.type) {
        case 'kill':
          if (scoring) {
            cKills++;
            if (ev.enemyType === 1) cCourierKills++;
            else cHunterKills++;
            cScore += killScore(ev.enemyType === 1 ? 1 : 0, combatDifficulty);
          }
          audio.playExplosion(false);
          break;
        case 'hit':
          cHitMarker = 1;
          audio.playHitMarker();
          break;
        case 'explosion':
          audio.playExplosion(true);
          break;
        case 'lock_acquired':
          audio.playLockTone(true);
          break;
        case 'missile_warning':
          cWarnSec = Math.max(cWarnSec, 2.0);
          if (typeof ev.enemy === 'number') cWarnEnemy = ev.enemy;
          break;
        case 'player_hit':
          cHitFlash = 1;
          cLastHitMs = performance.now();
          audio.playPlayerHit();
          break;
      }
    }
  };

  /** Project a sim-space point through the active camera into viewport fractions. */
  const projectToScreen = (
    cam: THREE.Camera,
    x: number,
    y: number,
    z: number,
  ): { x: number; y: number; onScreen: boolean; angleDeg: number } => {
    projV.set(x, z, -y);
    projCs.copy(projV).applyMatrix4(cam.matrixWorldInverse);
    const behind = projCs.z > 0;
    projV.project(cam);
    const onScreen = !behind && Math.abs(projV.x) < 0.94 && Math.abs(projV.y) < 0.9;
    const planar = Math.hypot(projCs.x, projCs.y);
    const angleDeg = planar < 1e-3 ? 180 : (Math.atan2(projCs.x, projCs.y) * 180) / Math.PI;
    return { x: (projV.x + 1) / 2, y: (1 - projV.y) / 2, onScreen, angleDeg };
  };

  const spawnWaveNow = (px: number, py: number, pz: number) => {
    cWave++;
    cWaveActive = true;
    cSinceSpawnSec = 0;
    cBannerSec = 2.2;
    const half = worldMeta ? 0.46 * worldMeta.sizeM : 400;
    postWorker({
      type: 'spawn_enemies',
      json: planWave(cWave, combatDifficulty, px, py, pz, half),
    });
  };

  /** Per-frame combat update (wave flow, firing, HUD view). Runs only while in a combat phase. */
  const updateCombat = (dt: number, paused: boolean, st: Float64Array | null) => {
    const inCombat = phase === 'combat' || phase === 'combat_over';
    if (!inCombat) return;
    const running = phase === 'combat' && !paused && !awaitingReset && st !== null;

    cHitFlash = Math.max(0, cHitFlash - dt * 2.2);
    cHitMarker = Math.max(0, cHitMarker - dt * 6);

    if (st) {
      aimVectorFromQuat(
        st[STATE_IDX.QW],
        st[STATE_IDX.QX],
        st[STATE_IDX.QY],
        st[STATE_IDX.QZ],
        settings.cameraUptiltDeg,
        cAim,
      );
      cHaveAim = true;
    }

    if (running && st) {
      cTimeSec += dt;
      postWorker({ type: 'aim', x: cAim[0], y: cAim[1], z: cAim[2] });

      // Gun
      cGunSoundSec -= dt;
      if (input.getFireHeld()) {
        postWorker({ type: 'fire_gun', x: cAim[0], y: cAim[1], z: cAim[2] });
        if (cGunSoundSec <= 0 && cWeapon[1] < 0.5) {
          cGunSoundSec = 0.07;
          audio.playGunShot();
        }
      }

      // Wave flow
      if (cPendingSpawn) {
        cPendingSpawn = false;
        spawnWaveNow(st[STATE_IDX.X], st[STATE_IDX.Y], st[STATE_IDX.Z]);
      } else if (cWaveActive) {
        cSinceSpawnSec += dt;
        if (cSinceSpawnSec > 1.5 && combatLayer.getEnemies().length === 0) {
          cWaveActive = false;
          cNextWaveSec = 3.5;
          cScore += Math.round(
            100 * cWave * (combatDifficulty === 2 ? 2 : combatDifficulty === 1 ? 1.5 : 1),
          );
        }
      } else if (cNextWaveSec > 0) {
        cNextWaveSec -= dt;
        if (cNextWaveSec <= 0) {
          cNextWaveSec = 0;
          spawnWaveNow(st[STATE_IDX.X], st[STATE_IDX.Y], st[STATE_IDX.Z]);
        }
      }
      if (cBannerSec > 0) cBannerSec = Math.max(0, cBannerSec - dt);

      // Lock tone while acquiring
      const lockState = Math.round(cLock[0]);
      if (lockState === 1 && cLastLockState !== 1) audio.playLockTone(false);
      cLastLockState = lockState;

      // Death conditions
      if (telemetry.crashed) {
        finishCombat(
          performance.now() - cLastHitMs < 4000
            ? 'Shot down by enemy fire'
            : 'Crashed into terrain or obstacle',
        );
      } else if (telemetry.batteryPct <= 0.05 || telemetry.batteryWh <= 0.01) {
        finishCombat('Battery depleted');
      }
    }

    // ---- HUD view ----
    const cam = scene.getActiveCamera();
    const view: CombatHudView = {
      active: true,
      difficulty: combatDifficulty,
      wave: cWave,
      kills: cKills,
      score: cScore,
      enemiesAlive: combatLayer.getEnemies().length,
      waveBannerSec: cBannerSec,
      heat: cWeapon[0],
      overheated: cWeapon[1] > 0.5,
      missiles: Math.round(cWeapon[2]),
      flares: Math.round(cWeapon[3]),
      missileCdSec: cWeapon[4],
      lockState: Math.round(cLock[0]) as LockState,
      lockProgress: cLock[2],
      lockTargetId: cLock[1],
      crosshair: { x: 0.5, y: 0.5, onScreen: true },
      markers: [],
      incoming: { active: false, onScreen: false, x: 0.5, y: 0.5, angleDeg: 0, distM: 0 },
      hitFlash: cHitFlash,
      hitMarker: cHitMarker,
    };

    if (st) {
      const px = st[STATE_IDX.X];
      const py = st[STATE_IDX.Y];
      const pz = st[STATE_IDX.Z];
      const ch = projectToScreen(cam, px + cAim[0] * 300, py + cAim[1] * 300, pz + cAim[2] * 300);
      view.crosshair = { x: ch.x, y: ch.y, onScreen: ch.onScreen };

      const markers: CombatHudMarker[] = [];
      for (const e of combatLayer.getEnemies()) {
        const p = projectToScreen(cam, e.x, e.y, e.z);
        markers.push({
          id: e.id,
          type: e.type,
          x: p.x,
          y: p.y,
          onScreen: p.onScreen,
          angleDeg: p.angleDeg,
          distM: Math.hypot(e.x - px, e.y - py, e.z - pz),
          hp: e.hp,
          charging: (e.flags & FLAG_CHARGING) !== 0,
          locked: (e.flags & FLAG_LOCKED) !== 0,
        });
      }
      view.markers = markers;

      // Incoming missile warning: nearest enemy missile targeting the player, or a charging launcher.
      let target: { x: number; y: number; z: number } | null = null;
      let best = Infinity;
      for (const m of combatLayer.getIncomingMissiles()) {
        const d = Math.hypot(m.x - px, m.y - py, m.z - pz);
        if (d < best) {
          best = d;
          target = m;
        }
      }
      if (!target && cWarnSec > 0) {
        const en = combatLayer.getEnemyById(cWarnEnemy);
        if (en) {
          target = en;
          best = Math.hypot(en.x - px, en.y - py, en.z - pz);
        }
      }
      if (target && phase === 'combat') {
        const p = projectToScreen(cam, target.x, target.y, target.z);
        view.incoming = {
          active: true,
          onScreen: p.onScreen,
          x: p.x,
          y: p.y,
          angleDeg: p.angleDeg,
          distM: best,
        };
        if (!paused) {
          cBeepSec -= dt;
          if (cBeepSec <= 0) {
            cBeepSec = Math.max(0.14, Math.min(0.55, best / 500));
            audio.playMissileWarning();
          }
        }
      }
    }
    if (cWarnSec > 0 && running) cWarnSec = Math.max(0, cWarnSec - dt);
    combatView = view;
  };

  const isInFlightPhase = (): boolean =>
    phase === 'fly_pickup' ||
    phase === 'fly_delivery' ||
    phase === 'free_flight' ||
    phase === 'combat';

  const shouldPauseSim = (): boolean =>
    settingsOpen ||
    pauseOpen ||
    controlsGuideOpen ||
    creditsOpen ||
    freeFlightSetupOpen ||
    combatSetupOpen ||
    phase === 'loading' ||
    phase === 'title' ||
    phase === 'board' ||
    phase === 'briefing' ||
    phase === 'delivered' ||
    phase === 'failed' ||
    phase === 'combat_over';

  const syncPause = () => {
    const paused = shouldPauseSim();
    postWorker({ type: 'pause', paused });
    input.setFlightActive(!paused);
    input.setCombatActive(phase === 'combat');
    const ambientOn =
      phase === 'title' ||
      phase === 'board' ||
      phase === 'briefing' ||
      pauseOpen ||
      settingsOpen ||
      controlsGuideOpen ||
      creditsOpen ||
      freeFlightSetupOpen ||
      combatSetupOpen;
    audio.setMenuAmbientActive(ambientOn);
  };

  const syncMissionTargetVisuals = () => {
    targetZone = buildTargetZone(phase, selectedContract, settings.hintTier);
    const obj = getActiveObjective(phase, selectedContract);
    scene.setMissionVisuals(targetZone, obj?.pad ?? null, obj?.verb ?? null);
  };

  const buildMissionHud = (): MissionHudView => {
    const obj = getActiveObjective(phase, selectedContract);
    if (!obj || !selectedContract) {
      return {
        phase,
        objectiveText: phase === 'free_flight' ? 'FREE FLIGHT' : phase === 'combat' ? 'COMBAT' : '',
        landmarkHint: '',
        distanceToPadM: null,
        remainingSec: null,
        payloadMassKg: 0,
        payloadLoaded: false,
        holdSec: 0,
        targetBearingDeg: null,
        targetExactBearing: false,
      };
    }

    const distanceToPadM = Math.hypot(telemetry.x - obj.pad.x, telemetry.y - obj.pad.y);
    const remainingSec = Math.max(0, selectedContract.deadlineSec - tracker.getElapsedSec());
    const exactBearing = settings.hintTier === 'circle_line';
    const bearingTargetX = exactBearing ? obj.pad.x : obj.circle.x;
    const bearingTargetY = exactBearing ? obj.pad.y : obj.circle.y;

    return {
      phase,
      objectiveText: `${obj.verb}: ${obj.pad.name}`,
      landmarkHint: obj.pad.landmarkHint,
      distanceToPadM,
      remainingSec,
      payloadMassKg: selectedContract.payloadMassKg,
      payloadLoaded,
      holdSec: tracker.getHoldSec(),
      targetBearingDeg: bearingDeg(telemetry.x, telemetry.y, bearingTargetX, bearingTargetY),
      targetExactBearing: exactBearing,
    };
  };

  const syncSettingsToSystems = (next: AppSettings) => {
    settings = next;
    saveSettings(next);
    scene.setCameraSettings(
      next.cameraUptiltDeg,
      next.fovDeg,
      next.speedFovEnabled,
      next.speedFovMaxDeg,
    );
    scene.setGraphicsSettings(next.pixelRatioCap, next.fogDistanceM, next.graphicsPreset);
    input.setConfig({
      expo: next.expo,
      keyboardSmoothing: next.keyboardSmoothing,
      gamepadCenterHover: next.gamepadCenterHover,
      gamepadDeadzone: next.gamepadDeadzone,
      gamepadExpo: next.gamepadExpo,
      keybinds: next.keybinds,
    });
    input.setGyroConfig({
      enabled: next.gyroEnabled,
      sensitivity: next.gyroSensitivity,
      deadzone: next.gyroDeadzone,
      invertPitch: next.gyroInvertPitch,
      smoothing: next.gyroSmoothing,
    });
    audio.setMuted(next.audioMuted);
    audio.setVolumes(next.masterVolume, next.effectsVolume);
    postWorker({ type: 'mode', mode: next.mode });
    postWorker({
      type: 'rates',
      rcRate: next.rcRate,
      superRate: next.superRate,
      expo: next.expo,
    });
    syncMissionTargetVisuals();
  };

  const finishContract = (outcome: 'DELIVERED' | 'FAILED', failureReason: string | null) => {
    if (!selectedContract || !worldMeta) return;
    lastResult = tracker.finalizeResult({
      worldSeed: worldMeta.seed,
      contract: selectedContract,
      outcome,
      failureReason,
      endBatteryWh: telemetry.batteryWh,
      damagePct: telemetry.damagePct,
      hintTier: settings.hintTier,
    });
    phase = outcome === 'DELIVERED' ? 'delivered' : 'failed';
    pauseOpen = false;
    payloadLoaded = false;
    postWorker({ type: 'set_payload', massKg: 0 });
    syncMissionTargetVisuals();
    syncPause();
    renderUi();
  };

  const enterCombatNow = (difficulty: Difficulty) => {
    if (backend !== 'wasm') return;
    audio.unlock();
    audio.reset();
    combatDifficulty = difficulty;
    combatSetupOpen = false;
    freeFlightSetupOpen = false;
    selectedContract = null;
    payloadLoaded = false;
    pauseOpen = false;
    combatResult = null;
    combatLayer.clear();
    resetCombatState();
    fogResetKey++;
    phase = 'combat';
    awaitingReset = true;
    scene.setTitleCinematic(false);
    scene.setTimeOfDay(settings.freeFlightTimeOfDay);
    scene.clearState();
    postWorker({ type: 'reset', seed: currentSeed });
    postWorker({ type: 'clear_enemies' });
    postWorker({ type: 'mode', mode: settings.mode });
    postWorker({
      type: 'rates',
      rcRate: settings.rcRate,
      superRate: settings.superRate,
      expo: settings.expo,
    });
    postWorker({ type: 'set_payload', massKg: 0 });
    syncMissionTargetVisuals();
    syncPause();
    renderUi();
  };

  const enterFreeFlightNow = (timeOfDay: TimeOfDay) => {
    cleanupCombat();
    audio.unlock();
    selectedContract = null;
    payloadLoaded = false;
    pauseOpen = false;
    freeFlightSetupOpen = false;
    fogResetKey++;
    phase = 'free_flight';
    awaitingReset = true;
    scene.setTitleCinematic(false);
    scene.setTimeOfDay(timeOfDay);
    scene.clearState();
    postWorker({ type: 'reset', seed: currentSeed });
    postWorker({ type: 'mode', mode: settings.mode });
    postWorker({
      type: 'rates',
      rcRate: settings.rcRate,
      superRate: settings.superRate,
      expo: settings.expo,
    });
    postWorker({ type: 'set_payload', massKg: 0 });
    syncMissionTargetVisuals();
    syncPause();
    renderUi();
  };

  const startContractFlight = () => {
    if (!selectedContract) return;
    cleanupCombat();
    audio.unlock();
    audio.reset();
    tracker.reset(55);
    payloadLoaded = false;
    pauseOpen = false;
    prevImpactSpeed = 0;
    lastResult = null;
    fogResetKey++;
    phase = 'fly_pickup';
    awaitingReset = true;
    scene.setTitleCinematic(false);
    scene.setTimeOfDay('midday');
    scene.clearState();

    postWorker({ type: 'reset', seed: currentSeed });
    postWorker({ type: 'mode', mode: settings.mode });
    postWorker({
      type: 'rates',
      rcRate: settings.rcRate,
      superRate: settings.superRate,
      expo: settings.expo,
    });
    postWorker({ type: 'set_payload', massKg: 0 });
    syncMissionTargetVisuals();
    syncPause();
    renderUi();
  };

  const resetFlight = () => {
    if (phase === 'combat') {
      enterCombatNow(combatDifficulty);
      return;
    }
    if ((phase === 'fly_pickup' || phase === 'fly_delivery') && selectedContract) {
      startContractFlight();
      return;
    }
    if (phase === 'free_flight') {
      awaitingReset = true;
      scene.clearState();
      postWorker({ type: 'reset', seed: currentSeed });
      postWorker({ type: 'mode', mode: settings.mode });
      postWorker({
        type: 'rates',
        rcRate: settings.rcRate,
        superRate: settings.superRate,
        expo: settings.expo,
      });
      syncPause();
      renderUi();
    }
  };

  const startWorldGeneration = (
    seed: number,
    targetAfterLoad: 'title' | 'board' | 'free_flight' | 'combat',
    forestDensity: ForestDensity = 'standard',
    keepTitleVisible = false,
  ) => {
    cleanupCombat();
    currentSeed = seed;
    pendingAfterLoad = targetAfterLoad;
    activeGenForestDensity = forestDensity;
    worldReady = false;
    if (!keepTitleVisible) {
      phase = 'loading';
      scene.setTitleCinematic(false);
    }
    loadingStage = 'Generating terrain, town, lake and forest...';
    selectedContract = null;
    lastResult = null;
    syncPause();
    renderUi();

    requestAnimationFrame(() => {
      const generated = generateWorld(defaultConfigJson, currentSeed, { forestDensity });
      worldMeta = generated.meta;
      loadingStage = 'Creating physics simulation from world config...';
      renderUi();
      postWorker({
        type: 'init',
        configJson: generated.configJson,
        seed: currentSeed,
        terrainRes: 256,
      });
    });
  };

  const quitToTitle = () => {
    cleanupCombat();
    combatSetupOpen = false;
    pauseOpen = false;
    settingsOpen = false;
    controlsGuideOpen = false;
    creditsOpen = false;
    freeFlightSetupOpen = false;
    selectedContract = null;
    payloadLoaded = false;
    postWorker({ type: 'set_payload', massKg: 0 });
    phase = 'title';
    scene.setTimeOfDay('midday');
    scene.setTitleCinematic(true);
    syncMissionTargetVisuals();
    syncPause();
    renderUi();
  };

  const openContractBoard = () => {
    cleanupCombat();
    combatSetupOpen = false;
    pauseOpen = false;
    settingsOpen = false;
    controlsGuideOpen = false;
    creditsOpen = false;
    freeFlightSetupOpen = false;
    payloadLoaded = false;
    postWorker({ type: 'set_payload', massKg: 0 });
    scene.setTimeOfDay('midday');
    if (!worldReady || loadedForestDensity !== 'standard') {
      contractBatchIndex = 0;
      startWorldGeneration(currentSeed, 'board', 'standard', false);
      return;
    }
    phase = 'board';
    scene.setTitleCinematic(false);
    syncMissionTargetVisuals();
    syncPause();
    renderUi();
  };

  const renderUi = () => {
    reactRoot.render(
      React.createElement(App, {
        version: APP_VERSION,
        telemetry,
        mission: buildMissionHud(),
        settings,
        cameraMode,
        backend,
        inputSource: input.getActiveSource(),
        gyroStatus: input.getGyroStatus(),
        borderWarning: {
          outside: borderOutsideSec > 0,
          countdownSec:
            (phase === 'fly_pickup' || phase === 'fly_delivery') && borderOutsideSec > 0
              ? Math.max(0, BORDER_FAIL_SEC - borderOutsideSec)
              : null,
        },
        onTouchVisible: (v) => input.setTouchVisible(v),
        onGyroRecalibrate: () => input.recalibrateGyro(),
        terrainJson,
        obstaclesJson,
        worldVersion,
        fogResetKey,
        worldMeta,
        worldReady,
        loadingStage,
        currentSeed,
        contracts,
        selectedContract,
        lastResult,
        targetZone,
        pauseOpen,
        settingsOpen,
        settingsInitialTab,
        controlsGuideOpen,
        creditsOpen,
        freeFlightSetupOpen,
        combatSetupOpen,
        combatDifficulty,
        combatView,
        combatResult,
        onSettingsChange: (next) => {
          syncSettingsToSystems(next);
          renderUi();
        },
        onSettingsToggle: (open, tab) => {
          settingsOpen = open;
          if (tab) settingsInitialTab = tab;
          syncPause();
          renderUi();
        },
        onPauseToggle: (open) => {
          if (!isInFlightPhase()) return;
          pauseOpen = open;
          syncPause();
          renderUi();
        },
        onControlsGuideToggle: (open) => {
          controlsGuideOpen = open;
          syncPause();
          renderUi();
        },
        onCreditsToggle: (open) => {
          creditsOpen = open;
          syncPause();
          renderUi();
        },
        onFreeFlightSetupToggle: (open) => {
          freeFlightSetupOpen = open;
          syncPause();
          renderUi();
        },
        onCombatSetupToggle: (open) => {
          combatSetupOpen = open;
          syncPause();
          renderUi();
        },
        onLaunchCombat: (difficulty) => {
          combatDifficulty = difficulty;
          combatSetupOpen = false;
          if (!worldReady) {
            startWorldGeneration(currentSeed, 'combat', 'standard', false);
          } else {
            enterCombatNow(difficulty);
          }
        },
        onRetryCombat: () => enterCombatNow(combatDifficulty),
        onCombatFire: (held) => input.setTouchFire(held),
        onCombatMissile: fireMissileNow,
        onCombatFlare: fireFlareNow,
        onCaptureKeyChange: (capturing) => {
          input.setCaptureMode(capturing);
        },
        onResetDefaults: () => {
          syncSettingsToSystems({
            ...DEFAULT_SETTINGS,
            keybinds: { ...DEFAULT_KEYBINDS },
          });
          renderUi();
        },
        onResetFlight: resetFlight,
        onTouchAxes: (a) =>
          a ? input.setTouchAxes(a.yaw, a.throttle, a.roll, a.pitch) : input.releaseTouch(),
        onCameraCycle: () => input.triggerCameraCycle(),
        onModeCycle: () => {
          syncSettingsToSystems({ ...settings, mode: ((settings.mode + 1) % 3) as FlightMode });
          renderUi();
        },
        onPlayFromTitle: openContractBoard,
        onQuitToTitle: quitToTitle,
        onSelectContract: (contract) => {
          selectedContract = contract;
          phase = 'briefing';
          syncPause();
          renderUi();
        },
        onRefreshContracts: () => {
          if (!worldMeta) return;
          contractBatchIndex++;
          contracts = generateContractsForWorld(worldMeta, contractBatchIndex);
          renderUi();
        },
        onRegenerateWorld: (nextSeed) => {
          contractBatchIndex = 0;
          startWorldGeneration(nextSeed, 'board', 'standard', false);
        },
        onHintTierChange: (tier) => {
          syncSettingsToSystems({ ...settings, hintTier: tier });
          renderUi();
        },
        onStartContract: startContractFlight,
        onBackToBoard: openContractBoard,
        onRetryContract: startContractFlight,
        onFreeFlight: () => {
          enterFreeFlightNow(settings.freeFlightTimeOfDay);
        },
        onLaunchCustomFreeFlight: (seed, forestDensity, timeOfDay) => {
          syncSettingsToSystems({
            ...settings,
            freeFlightForestDensity: forestDensity,
            freeFlightTimeOfDay: timeOfDay,
          });
          freeFlightSetupOpen = false;
          if (!worldReady || seed !== currentSeed || forestDensity !== loadedForestDensity) {
            contractBatchIndex = 0;
            startWorldGeneration(seed, 'free_flight', forestDensity, false);
          } else {
            enterFreeFlightNow(timeOfDay);
          }
        },
        onToggleAudioMute: () => {
          audio.unlock();
          syncSettingsToSystems({ ...settings, audioMuted: !settings.audioMuted });
          renderUi();
        },
        onToggleMinimapRotate: () => {
          syncSettingsToSystems({ ...settings, minimapRotating: !settings.minimapRotating });
          renderUi();
        },
        onHoverBlip: () => audio.playHoverBlip(),
        onClickBlip: () => audio.playClickBlip(),
        onBackBlip: () => audio.playBackBlip(),
        onLockedBlip: () => audio.playLockedBlip(),
        onUnlockAudio: () => audio.unlock(),
      }),
    );
  };

  const input = new InputManager({
    onModeChange: (mode: FlightMode) => {
      syncSettingsToSystems({ ...settings, mode });
      renderUi();
    },
    onCameraCycle: () => {
      const idx = CAMERA_CYCLE.indexOf(cameraMode);
      cameraMode = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length];
      scene.setCameraMode(cameraMode);
      renderUi();
    },
    onReset: resetFlight,
    onFireMissile: fireMissileNow,
    onFireFlare: fireFlareNow,
    onToggleSettings: () => {
      if (!isInFlightPhase()) return;
      settingsOpen = !settingsOpen;
      if (settingsOpen) settingsInitialTab = 'handling';
      syncPause();
      renderUi();
    },
    onTogglePause: () => {
      if (!isInFlightPhase()) return;
      pauseOpen = !pauseOpen;
      if (pauseOpen) {
        audio.playClickBlip();
      } else {
        audio.playBackBlip();
      }
      syncPause();
      renderUi();
    },
  });
  input.setConfig({
    expo: settings.expo,
    keyboardSmoothing: settings.keyboardSmoothing,
    gamepadCenterHover: settings.gamepadCenterHover,
    gamepadDeadzone: settings.gamepadDeadzone,
    gamepadExpo: settings.gamepadExpo,
    keybinds: settings.keybinds,
  });
  input.setGyroConfig({
    enabled: settings.gyroEnabled,
    sensitivity: settings.gyroSensitivity,
    deadzone: settings.gyroDeadzone,
    invertPitch: settings.gyroInvertPitch,
    smoothing: settings.gyroSmoothing,
  });
  input.setFlightActive(false);

  const unlockAudioOnce = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockAudioOnce);
    window.removeEventListener('keydown', unlockAudioOnce);
  };
  window.addEventListener('pointerdown', unlockAudioOnce);
  window.addEventListener('keydown', unlockAudioOnce);

  (window as unknown as { __setTargetZone?: (z: TargetZone | null) => void }).__setTargetZone = (
    zone: TargetZone | null,
  ) => {
    targetZone = zone;
    renderUi();
  };

  (window as unknown as Record<string, unknown>).__game = {
    get: () => ({
      phase,
      telemetry,
      selectedContract,
      worldMeta,
      contracts,
      obstaclesJson,
      terrainJson,
      lastResult,
      payloadLoaded,
      pauseOpen,
    }),
    setCtrl: (c: { throttle: number; roll: number; pitch: number; yaw: number } | null) => {
      testCtrl = c;
    },
  };

  worker.onmessage = (ev: MessageEvent<WorkerOutMessage>) => {
    const msg = ev.data;
    if (msg.type === 'default_config') {
      defaultConfigJson = msg.configJson;
      backend = msg.backend;
      startWorldGeneration(currentSeed, 'title', 'standard', true);
    } else if (msg.type === 'ready') {
      backend = msg.backend;
      terrainJson = msg.terrainJson;
      obstaclesJson = msg.obstaclesJson;
      worldVersion++;
      worldReady = true;
      loadedForestDensity = activeGenForestDensity;
      if (worldMeta) {
        worldMeta.lake.waterLevelZ = computeWaterLevelFromTerrain(terrainJson, worldMeta.lake);
        contracts = generateContractsForWorld(worldMeta, contractBatchIndex);
      }
      scene.loadWorld(terrainJson, obstaclesJson, worldMeta);
      postWorker({ type: 'mode', mode: settings.mode });
      postWorker({
        type: 'rates',
        rcRate: settings.rcRate,
        superRate: settings.superRate,
        expo: settings.expo,
      });

      if (pendingAfterLoad === 'free_flight') {
        enterFreeFlightNow(settings.freeFlightTimeOfDay);
      } else if (pendingAfterLoad === 'combat') {
        enterCombatNow(combatDifficulty);
      } else if (pendingAfterLoad === 'board') {
        phase = 'board';
        scene.setTitleCinematic(false);
        syncMissionTargetVisuals();
        syncPause();
        renderUi();
      } else {
        phase = 'title';
        scene.setTitleCinematic(true);
        syncMissionTargetVisuals();
        syncPause();
        renderUi();
      }
    } else if (msg.type === 'world') {
      terrainJson = msg.terrainJson;
      obstaclesJson = msg.obstaclesJson;
      worldVersion++;
      awaitingReset = false;
      if (worldMeta) {
        worldMeta.lake.waterLevelZ = computeWaterLevelFromTerrain(terrainJson, worldMeta.lake);
      }
      scene.loadWorld(terrainJson, obstaclesJson, worldMeta);
      renderUi();
    } else if (msg.type === 'state') {
      backend = msg.backend;
      if (!awaitingReset) {
        scene.pushSnapshot(msg.state);
      }
    } else if (msg.type === 'combat') {
      if ((phase === 'combat' || phase === 'combat_over') && !awaitingReset) {
        combatLayer.setEntities(msg.entities);
        cLock = msg.lock;
        cWeapon = msg.weapon;
        const events = parseEvents(msg.events);
        if (events.length > 0) {
          combatLayer.handleEvents(events);
          handleCombatEvents(events);
        }
      }
    } else if (msg.type === 'error') {
      console.error('[sim.worker]', msg.message);
    }
  };

  postWorker({ type: 'get_default_config' });

  let lastFrameMs = performance.now();
  let lastUiMs = 0;

  const tick = (nowMs: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    const paused = shouldPauseSim();
    const sampled = input.sample(dt);
    const ctrl = testCtrl ? { ...sampled, ...testCtrl } : sampled;
    if (settings.mode !== 2 && settings.turnAssist > 0) {
      // Turn assist: banking also yaws, so roll curves the flight path like a plane.
      ctrl.yaw = Math.max(-1, Math.min(1, ctrl.yaw + settings.turnAssist * ctrl.roll));
    }
    lastThrottle = ctrl.throttle;

    if (!paused) {
      postWorker({
        type: 'input',
        throttle: ctrl.throttle,
        roll: ctrl.roll,
        pitch: ctrl.pitch,
        yaw: ctrl.yaw,
      });
    }

    combatLayer.update(dt);
    const st = scene.render(dt);
    if (st) {
      const att = simQuatToAttitude(
        st[STATE_IDX.QW],
        st[STATE_IDX.QX],
        st[STATE_IDX.QY],
        st[STATE_IDX.QZ],
      );
      const speedMs = Math.hypot(
        st[STATE_IDX.VX],
        st[STATE_IDX.VY],
        st[STATE_IDX.VZ],
      );
      const z = st[STATE_IDX.Z];
      const groundZ = st[STATE_IDX.GROUND_Z_BELOW];

      telemetry = {
        x: st[STATE_IDX.X],
        y: st[STATE_IDX.Y],
        z,
        agl: Math.max(0, z - groundZ),
        speedMs,
        vSpeedMs: st[STATE_IDX.VZ],
        headingDeg: att.headingDeg,
        pitchDeg: att.pitchDeg,
        rollDeg: att.rollDeg,
        batteryPct: st[STATE_IDX.BATTERY_PCT],
        batteryWh: st[STATE_IDX.BATTERY_WH],
        powerW: st[STATE_IDX.POWER_W],
        damagePct: st[STATE_IDX.DAMAGE_PCT],
        crashed: st[STATE_IDX.CRASHED] > 0.5,
        grounded: st[STATE_IDX.GROUNDED] > 0.5,
        nearestObstacleM: st[STATE_IDX.NEAREST_OBSTACLE_DIST],
        throttle: lastThrottle,
        lastImpactSpeed: st[STATE_IDX.LAST_IMPACT_SPEED],
      };

      // Mission-area border: time spent continuously outside +-0.46 * world size
      const borderHalf = worldMeta ? 0.46 * worldMeta.sizeM : null;
      const outsideBorder =
        borderHalf !== null &&
        (Math.abs(telemetry.x) > borderHalf || Math.abs(telemetry.y) > borderHalf);
      if (!outsideBorder) {
        borderOutsideSec = 0;
      } else if (!paused && !awaitingReset) {
        borderOutsideSec += dt;
      }

      // Active contract state machine update
      if (
        !paused &&
        !awaitingReset &&
        (phase === 'fly_pickup' || phase === 'fly_delivery') &&
        selectedContract
      ) {
        tracker.captureStartBattery(telemetry.batteryWh);
        tracker.step(dt, ctrl);

        let failedReason: string | null = null;
        if (telemetry.crashed) {
          failedReason = 'Crashed into terrain or obstacle';
        } else if (telemetry.batteryPct <= 0.05 || telemetry.batteryWh <= 0.01) {
          failedReason = 'Battery depleted before delivery';
        } else if (tracker.getElapsedSec() > selectedContract.deadlineSec) {
          failedReason = 'Contract deadline missed';
        } else if (borderOutsideSec > BORDER_FAIL_SEC) {
          failedReason = 'Left the mission area';
        } else if (
          worldMeta &&
          Math.hypot(telemetry.x - worldMeta.lake.x, telemetry.y - worldMeta.lake.y) <=
            worldMeta.lake.radius + 6 &&
          groundZ < worldMeta.lake.waterLevelZ - 0.1 &&
          telemetry.z <= worldMeta.lake.waterLevelZ + 0.25
        ) {
          failedReason = 'Landed in lake water';
        } else if (telemetry.damagePct > selectedContract.fragility.maxDamagePct) {
          failedReason = `Hull damage exceeded fragility limit (${selectedContract.fragility.maxDamagePct}%)`;
        } else if (telemetry.lastImpactSpeed !== prevImpactSpeed) {
          prevImpactSpeed = telemetry.lastImpactSpeed;
          if (
            payloadLoaded &&
            telemetry.lastImpactSpeed > selectedContract.fragility.maxImpactSpeedMs
          ) {
            failedReason = `Impact (${telemetry.lastImpactSpeed.toFixed(1)} m/s) exceeded fragility limit (${selectedContract.fragility.maxImpactSpeedMs.toFixed(1)} m/s)`;
          }
        }

        if (failedReason) {
          audio.update(dt, false, 999);
          finishContract('FAILED', failedReason);
        } else {
          const obj = getActiveObjective(phase, selectedContract);
          if (obj) {
            const distToPad = Math.hypot(telemetry.x - obj.pad.x, telemetry.y - obj.pad.y);
            const onPad =
              distToPad <= PAD_CAPTURE_RADIUS_M &&
              telemetry.speedMs < PAD_MAX_SPEED_MS &&
              (telemetry.grounded || telemetry.agl < 0.45);
            const hold = tracker.updatePadHold(dt, onPad);

            audio.update(dt, true, distToPad);

            if (hold >= PAD_HOLD_REQUIRED_S) {
              if (phase === 'fly_pickup') {
                tracker.setPickupAccuracy(distToPad);
                tracker.resetHold();
                payloadLoaded = true;
                prevImpactSpeed = telemetry.lastImpactSpeed;
                postWorker({ type: 'set_payload', massKg: selectedContract.payloadMassKg });
                phase = 'fly_delivery';
                audio.reset();
                syncMissionTargetVisuals();
                renderUi();
              } else {
                tracker.setDeliveryAccuracy(distToPad);
                tracker.resetHold();
                payloadLoaded = false;
                postWorker({ type: 'set_payload', massKg: 0 });
                audio.update(dt, false, 999);
                finishContract('DELIVERED', null);
              }
            }
          }
        }
      } else {
        audio.update(dt, false, 999);
      }

      updateCombat(dt, paused, st);

      if (!paused && nowMs - lastUiMs >= 16) {
        lastUiMs = nowMs;
        renderUi();
      }
    }

    requestAnimationFrame(tick);
  };

  renderUi();
  requestAnimationFrame(tick);
}

main();
