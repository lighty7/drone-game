import './styles/main.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { InputManager } from './input/inputManager';
import { simQuatToAttitude } from './render/coords';
import { DroneScene } from './render/scene';
import {
  DEFAULT_SETTINGS,
  STATE_IDX,
  type AppSettings,
  type CameraMode,
  type FlightMode,
  type HintTier,
  type SimBackend,
  type TargetZone,
  type WorkerInMessage,
  type WorkerOutMessage,
} from './sim/protocol';
import { ProximityAudio } from './game/audio';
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

const SETTINGS_STORAGE_KEY = 'fpv_delivery_settings_v1';
const CAMERA_CYCLE: CameraMode[] = ['fpv', 'chase', 'map'];

function isHintTier(v: unknown): v is HintTier {
  return v === 'off' || v === 'circle' || v === 'circle_line';
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      cameraUptiltDeg:
        typeof parsed.cameraUptiltDeg === 'number'
          ? parsed.cameraUptiltDeg
          : DEFAULT_SETTINGS.cameraUptiltDeg,
      fovDeg: typeof parsed.fovDeg === 'number' ? parsed.fovDeg : DEFAULT_SETTINGS.fovDeg,
      rcRate: typeof parsed.rcRate === 'number' ? parsed.rcRate : DEFAULT_SETTINGS.rcRate,
      superRate:
        typeof parsed.superRate === 'number' ? parsed.superRate : DEFAULT_SETTINGS.superRate,
      expo: typeof parsed.expo === 'number' ? parsed.expo : DEFAULT_SETTINGS.expo,
      mode: parsed.mode === 1 || parsed.mode === 2 ? parsed.mode : 0,
      gamepadCenterHover:
        typeof parsed.gamepadCenterHover === 'boolean'
          ? parsed.gamepadCenterHover
          : DEFAULT_SETTINGS.gamepadCenterHover,
      hintTier: isHintTier(parsed.hintTier) ? parsed.hintTier : DEFAULT_SETTINGS.hintTier,
      audioMuted:
        typeof parsed.audioMuted === 'boolean' ? parsed.audioMuted : DEFAULT_SETTINGS.audioMuted,
      minimapRotating:
        typeof parsed.minimapRotating === 'boolean'
          ? parsed.minimapRotating
          : DEFAULT_SETTINGS.minimapRotating,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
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
  let settingsOpen = false;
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
  let loadingStage = 'Requesting simulation engine defaults...';
  let phase: GamePhase = 'loading';
  let contractBatchIndex = 0;
  let contracts: ContractSpec[] = [];
  let selectedContract: ContractSpec | null = null;
  let lastResult: ContractResult | null = null;
  let payloadLoaded = false;
  let prevImpactSpeed = 0;
  let awaitingReset = false;
  let testCtrl: { throttle: number; roll: number; pitch: number; yaw: number } | null = null;

  const tracker = new FlightMetricsTracker();
  const proximityAudio = new ProximityAudio();
  proximityAudio.setMuted(settings.audioMuted);

  const scene = new DroneScene(viewportEl);
  scene.setCameraMode(cameraMode);
  scene.setCameraSettings(settings.cameraUptiltDeg, settings.fovDeg);

  const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), {
    type: 'module',
  });

  const postWorker = (msg: WorkerInMessage) => worker.postMessage(msg);
  const reactRoot = ReactDOM.createRoot(uiRootEl);

  const shouldPauseSim = (): boolean =>
    settingsOpen ||
    phase === 'loading' ||
    phase === 'board' ||
    phase === 'briefing' ||
    phase === 'delivered' ||
    phase === 'failed';

  const syncPause = () => {
    postWorker({ type: 'pause', paused: shouldPauseSim() });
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
    scene.setCameraSettings(next.cameraUptiltDeg, next.fovDeg);
    input.setConfig(next.expo, next.gamepadCenterHover);
    proximityAudio.setMuted(next.audioMuted);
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
    payloadLoaded = false;
    postWorker({ type: 'set_payload', massKg: 0 });
    syncMissionTargetVisuals();
    syncPause();
    renderUi();
  };

  const startContractFlight = () => {
    if (!selectedContract) return;
    proximityAudio.unlock();
    proximityAudio.reset();
    tracker.reset(55);
    payloadLoaded = false;
    prevImpactSpeed = 0;
    lastResult = null;
    fogResetKey++;
    phase = 'fly_pickup';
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
    }
  };

  const startWorldGeneration = (seed: number) => {
    currentSeed = seed;
    phase = 'loading';
    loadingStage = 'Generating terrain, town, lake and forest...';
    selectedContract = null;
    lastResult = null;
    syncPause();
    renderUi();

    // Yield one frame so the loading overlay paints cleanly before synchronous generation/worker init
    requestAnimationFrame(() => {
      const generated = generateWorld(defaultConfigJson, currentSeed);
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

  const renderUi = () => {
    reactRoot.render(
      React.createElement(App, {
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
        loadingStage,
        currentSeed,
        contracts,
        selectedContract,
        lastResult,
        targetZone,
        settingsOpen,
        onSettingsChange: (next) => {
          syncSettingsToSystems(next);
          renderUi();
        },
        onSettingsToggle: (open) => {
          settingsOpen = open;
          syncPause();
          renderUi();
        },
        onResetDefaults: () => {
          syncSettingsToSystems({ ...DEFAULT_SETTINGS });
          renderUi();
        },
        onResetFlight: resetFlight,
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
          startWorldGeneration(nextSeed);
        },
        onHintTierChange: (tier) => {
          syncSettingsToSystems({ ...settings, hintTier: tier });
          renderUi();
        },
        onStartContract: startContractFlight,
        onBackToBoard: () => {
          phase = 'board';
          payloadLoaded = false;
          postWorker({ type: 'set_payload', massKg: 0 });
          syncMissionTargetVisuals();
          syncPause();
          renderUi();
        },
        onRetryContract: startContractFlight,
        onFreeFlight: () => {
          proximityAudio.unlock();
          selectedContract = null;
          payloadLoaded = false;
          phase = 'free_flight';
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
          syncMissionTargetVisuals();
          syncPause();
          renderUi();
        },
        onToggleAudioMute: () => {
          proximityAudio.unlock();
          syncSettingsToSystems({ ...settings, audioMuted: !settings.audioMuted });
          renderUi();
        },
        onToggleMinimapRotate: () => {
          syncSettingsToSystems({ ...settings, minimapRotating: !settings.minimapRotating });
          renderUi();
        },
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
      settingsOpen = !settingsOpen;
      syncPause();
      renderUi();
    },
  });
  input.setConfig(settings.expo, settings.gamepadCenterHover);

  const unlockAudioOnce = () => {
    proximityAudio.unlock();
    window.removeEventListener('pointerdown', unlockAudioOnce);
    window.removeEventListener('keydown', unlockAudioOnce);
  };
  window.addEventListener('pointerdown', unlockAudioOnce);
  window.addEventListener('keydown', unlockAudioOnce);

  // Hook for external testing if needed
  (window as unknown as { __setTargetZone?: (z: TargetZone | null) => void }).__setTargetZone = (
    zone: TargetZone | null,
  ) => {
    targetZone = zone;
    renderUi();
  };

  (window as unknown as Record<string, unknown>).__game = {
    get: () => ({ phase, telemetry, selectedContract, worldMeta, contracts, obstaclesJson, terrainJson, lastResult, payloadLoaded }),
    setCtrl: (c: { throttle: number; roll: number; pitch: number; yaw: number } | null) => {
      testCtrl = c;
    },
  };

  worker.onmessage = (ev: MessageEvent<WorkerOutMessage>) => {
    const msg = ev.data;
    if (msg.type === 'default_config') {
      defaultConfigJson = msg.configJson;
      backend = msg.backend;
      startWorldGeneration(currentSeed);
    } else if (msg.type === 'ready') {
      backend = msg.backend;
      terrainJson = msg.terrainJson;
      obstaclesJson = msg.obstaclesJson;
      worldVersion++;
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
      phase = 'board';
      syncMissionTargetVisuals();
      syncPause();
      renderUi();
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
      if (!paused && !awaitingReset && (phase === 'fly_pickup' || phase === 'fly_delivery') && selectedContract) {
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
          proximityAudio.update(dt, false, 999);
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

            proximityAudio.update(dt, true, distToPad);

            if (hold >= PAD_HOLD_REQUIRED_S) {
              if (phase === 'fly_pickup') {
                tracker.setPickupAccuracy(distToPad);
                tracker.resetHold();
                payloadLoaded = true;
                prevImpactSpeed = telemetry.lastImpactSpeed;
                postWorker({ type: 'set_payload', massKg: selectedContract.payloadMassKg });
                phase = 'fly_delivery';
                proximityAudio.reset();
                syncMissionTargetVisuals();
                renderUi();
              } else {
                tracker.setDeliveryAccuracy(distToPad);
                tracker.resetHold();
                payloadLoaded = false;
                postWorker({ type: 'set_payload', massKg: 0 });
                proximityAudio.update(dt, false, 999);
                finishContract('DELIVERED', null);
              }
            }
          }
        }
      } else {
        proximityAudio.update(dt, false, 999);
      }

      if (nowMs - lastUiMs >= 16) {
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
