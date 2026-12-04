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
  type SimBackend,
  type TargetZone,
  type WorkerInMessage,
  type WorkerOutMessage,
} from './sim/protocol';
import type { TelemetryView } from './hud/HudOverlay';
import { App } from './ui/App';

const SETTINGS_STORAGE_KEY = 'fpv_delivery_settings_v1';
const CAMERA_CYCLE: CameraMode[] = ['fpv', 'chase', 'map'];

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
  let targetZone: TargetZone | null = null;
  let telemetry: TelemetryView = { ...INITIAL_TELEMETRY };
  let lastThrottle = 0.5;
  let currentSeed = 1337;

  const scene = new DroneScene(viewportEl);
  scene.setCameraMode(cameraMode);
  scene.setCameraSettings(settings.cameraUptiltDeg, settings.fovDeg);

  const worker = new Worker(new URL('./worker/sim.worker.ts', import.meta.url), {
    type: 'module',
  });

  const postWorker = (msg: WorkerInMessage) => worker.postMessage(msg);

  const reactRoot = ReactDOM.createRoot(uiRootEl);

  const syncSettingsToSystems = (next: AppSettings) => {
    settings = next;
    saveSettings(next);
    scene.setCameraSettings(next.cameraUptiltDeg, next.fovDeg);
    input.setConfig(next.expo, next.gamepadCenterHover);
    postWorker({ type: 'mode', mode: next.mode });
    postWorker({
      type: 'rates',
      rcRate: next.rcRate,
      superRate: next.superRate,
      expo: next.expo,
    });
  };

  const resetFlight = () => {
    postWorker({ type: 'reset', seed: currentSeed });
  };

  const renderUi = () => {
    reactRoot.render(
      React.createElement(App, {
        telemetry,
        settings,
        cameraMode,
        backend,
        inputSource: input.getActiveSource(),
        terrainJson,
        obstaclesJson,
        worldVersion,
        targetZone,
        settingsOpen,
        onSettingsChange: (next) => {
          syncSettingsToSystems(next);
          renderUi();
        },
        onSettingsToggle: (open) => {
          settingsOpen = open;
          renderUi();
        },
        onResetDefaults: () => {
          syncSettingsToSystems({ ...DEFAULT_SETTINGS });
          renderUi();
        },
        onResetFlight: resetFlight,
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
      renderUi();
    },
  });
  input.setConfig(settings.expo, settings.gamepadCenterHover);

  // Hook for Phase 2 mission system to set/clear a fuzzy target circle on the minimap
  (window as unknown as { __setTargetZone?: (z: TargetZone | null) => void }).__setTargetZone = (
    zone: TargetZone | null,
  ) => {
    targetZone = zone;
    renderUi();
  };

  worker.onmessage = (ev: MessageEvent<WorkerOutMessage>) => {
    const msg = ev.data;
    if (msg.type === 'ready') {
      backend = msg.backend;
      terrainJson = msg.terrainJson;
      obstaclesJson = msg.obstaclesJson;
      worldVersion++;
      scene.loadWorld(terrainJson, obstaclesJson);
      postWorker({ type: 'mode', mode: settings.mode });
      postWorker({
        type: 'rates',
        rcRate: settings.rcRate,
        superRate: settings.superRate,
        expo: settings.expo,
      });
      renderUi();
    } else if (msg.type === 'world') {
      terrainJson = msg.terrainJson;
      obstaclesJson = msg.obstaclesJson;
      worldVersion++;
      scene.loadWorld(terrainJson, obstaclesJson);
      renderUi();
    } else if (msg.type === 'state') {
      backend = msg.backend;
      scene.pushSnapshot(msg.state);
    } else if (msg.type === 'error') {
      console.error('[sim.worker]', msg.message);
    }
  };

  postWorker({ type: 'init', configJson: '', seed: currentSeed, terrainRes: 96 });

  let lastFrameMs = performance.now();
  let lastUiMs = 0;

  const tick = (nowMs: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    const ctrl = input.sample(dt);
    lastThrottle = ctrl.throttle;
    postWorker({
      type: 'input',
      throttle: ctrl.throttle,
      roll: ctrl.roll,
      pitch: ctrl.pitch,
      yaw: ctrl.yaw,
    });

    const st = scene.render(dt);
    if (st && nowMs - lastUiMs >= 16) {
      lastUiMs = nowMs;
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
      };
      renderUi();
    }

    requestAnimationFrame(tick);
  };

  renderUi();
  requestAnimationFrame(tick);
}

main();
