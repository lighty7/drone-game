export const STATE_LEN = 28;

export const STATE_IDX = {
  T: 0,
  X: 1,
  Y: 2,
  Z: 3,
  QW: 4,
  QX: 5,
  QY: 6,
  QZ: 7,
  VX: 8,
  VY: 9,
  VZ: 10,
  WX: 11,
  WY: 12,
  WZ: 13,
  W1: 14,
  W2: 15,
  W3: 16,
  W4: 17,
  THRUST_N: 18,
  POWER_W: 19,
  BATTERY_WH: 20,
  BATTERY_PCT: 21,
  DAMAGE_PCT: 22,
  CRASHED: 23,
  GROUNDED: 24,
  LAST_IMPACT_SPEED: 25,
  GROUND_Z_BELOW: 26,
  NEAREST_OBSTACLE_DIST: 27,
} as const;

export type FlightMode = 0 | 1 | 2;

export const FLIGHT_MODE_LABELS: Record<FlightMode, string> = {
  0: 'ANGLE',
  1: 'GPS-ASSIST',
  2: 'ACRO',
};

export type CameraMode = 'fpv' | 'chase' | 'map';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  fpv: 'FPV',
  chase: 'CHASE',
  map: 'MAP',
};

export interface ControlInput {
  throttle: number; // [0, 1]
  roll: number; // [-1, 1]
  pitch: number; // [-1, 1]
  yaw: number; // [-1, 1]
}

export interface RatesConfig {
  rcRate: number;
  superRate: number;
  expo: number;
}

export type HintTier = 'off' | 'circle' | 'circle_line';

export const HINT_TIER_LABELS: Record<HintTier, string> = {
  off: 'OFF (1.5x)',
  circle: 'CIRCLE (1.0x)',
  circle_line: 'CIRCLE + LINE (0.8x)',
};

export const HINT_MULTIPLIERS: Record<HintTier, number> = {
  off: 1.5,
  circle: 1.0,
  circle_line: 0.8,
};

export interface AppSettings {
  cameraUptiltDeg: number;
  fovDeg: number;
  rcRate: number;
  superRate: number;
  expo: number;
  mode: FlightMode;
  gamepadCenterHover: boolean;
  hintTier: HintTier;
  audioMuted: boolean;
  minimapRotating: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  cameraUptiltDeg: 25,
  fovDeg: 95,
  rcRate: 1.0,
  superRate: 0.7,
  expo: 0.25,
  mode: 0,
  gamepadCenterHover: true,
  hintTier: 'circle',
  audioMuted: false,
  minimapRotating: false,
};

/**
 * Fuzzy delivery target zone hook for the minimap and map view.
 */
export interface TargetZone {
  x: number;
  y: number;
  radiusM: number;
  label?: string;
  showCircle: boolean;
  showExactLine: boolean;
  exactPadX?: number;
  exactPadY?: number;
}

export type SimBackend = 'wasm' | 'mock';

export type WorkerInMessage =
  | { type: 'get_default_config' }
  | { type: 'init'; configJson?: string; seed?: number; terrainRes?: number }
  | { type: 'input'; throttle: number; roll: number; pitch: number; yaw: number }
  | { type: 'mode'; mode: FlightMode }
  | { type: 'rates'; rcRate: number; superRate: number; expo: number }
  | { type: 'reset'; seed?: number }
  | { type: 'pause'; paused: boolean }
  | { type: 'set_payload'; massKg: number }
  | { type: 'apply_upgrades'; json: string };

export type WorkerOutMessage =
  | {
      type: 'default_config';
      configJson: string;
      backend: SimBackend;
    }
  | {
      type: 'ready';
      backend: SimBackend;
      dt: number;
      terrainJson: string;
      obstaclesJson: string;
      seed: number;
    }
  | {
      type: 'world';
      terrainJson: string;
      obstaclesJson: string;
      seed: number;
    }
  | {
      type: 'state';
      state: Float64Array;
      backend: SimBackend;
    }
  | {
      type: 'error';
      message: string;
    };
