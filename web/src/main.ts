import './styles/main.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { InputManager } from './input/inputManager';
import { simQuatToAttitude } from './render/coords';
import { DroneScene } from './render/scene';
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

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, keybinds: { ...DEFAULT_KEYBINDS } };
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
        : DEFAULT_SETTINGS.graphicsPreset,
      pixelRatioCap: numOr(parsed.pixelRatioCap, DEFAULT_SETTINGS.pixelRatioCap, 0.75, 2.5),
      fogDistanceM: numOr(parsed.fogDistanceM, DEFAULT_SETTINGS.fogDistanceM, 300, 1600),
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
    };
  } catch {
    return { ...DEFAULT_SETTINGS, keybinds: { ...DEFAULT_KEYBINDS } };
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
  let pendingAfterLoad: 'title' | 'board' | 'free_flight' = 'title';
  let loadingStage = 'Initializing simulation engine...';
  let phase: GamePhase = 'title';
  let contractBatchIndex = 0;
  let contracts: ContractSpec[] = [];
  let selectedContract: ContractSpec | null = null;
  let lastResult: ContractResult | null = null;
  let payloadLoaded = false;
  let prevImpactSpeed = 0;
  let awaitingReset = false;
  let testCtrl: { throttle: number; roll: number; pitch: number; yaw: number } | null = null;

  const tracker = new FlightMetricsTracker();
  const audio = new GameAudio();
  audio.setMuted(settings.audioMuted);
  audio.setVolumes(settings.masterVolume, settings.effectsVolume);
  audio.setMenuAmbientActive(true);

  const scene = new DroneScene(viewportEl);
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

  const isInFlightPhase = (): boolean =>
    phase === 'fly_pickup' || phase === 'fly_delivery' || phase === 'free_flight';

  const shouldPauseSim = (): boolean =>
    settingsOpen ||
    pauseOpen ||
    controlsGuideOpen ||
    creditsOpen ||
    freeFlightSetupOpen ||
    phase === 'loading' ||
    phase === 'title' ||
    phase === 'board' ||
    phase === 'briefing' ||
    phase === 'delivered' ||
    phase === 'failed';

  const syncPause = () => {
    const paused = shouldPauseSim();
    postWorker({ type: 'pause', paused });
    input.setFlightActive(!paused);
    const ambientOn =
      phase === 'title' ||
      phase === 'board' ||
      phase === 'briefing' ||
      pauseOpen ||
      settingsOpen ||
      controlsGuideOpen ||
      creditsOpen ||
      freeFlightSetupOpen;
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
        objectiveText: phase === 'free_flight' ? 'FREE FLIGHT' : '',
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

  const enterFreeFlightNow = (timeOfDay: TimeOfDay) => {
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
    targetAfterLoad: 'title' | 'board' | 'free_flight',
    forestDensity: ForestDensity = 'standard',
    keepTitleVisible = false,
  ) => {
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
        terrainRes: 96,
      });
    });
  };

  const quitToTitle = () => {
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
