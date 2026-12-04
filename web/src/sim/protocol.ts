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

export type KeyAction =
  | 'pitchForward'
  | 'pitchBack'
  | 'rollLeft'
  | 'rollRight'
  | 'yawLeft'
  | 'yawRight'
  | 'throttleUp'
  | 'throttleDown'
  | 'modeAngle'
  | 'modeGps'
  | 'modeAcro'
  | 'cycleCamera'
  | 'resetFlight'
  | 'pause'
  | 'fireGun'
  | 'fireMissile'
  | 'fireFlare';

export type KeyBindings = Record<KeyAction, string>;

export const DEFAULT_KEYBINDS: KeyBindings = {
  pitchForward: 'KeyW',
  pitchBack: 'KeyS',
  rollLeft: 'KeyA',
  rollRight: 'KeyD',
  yawLeft: 'KeyQ',
  yawRight: 'KeyE',
  throttleUp: 'Space',
  throttleDown: 'ShiftLeft',
  modeAngle: 'Digit1',
  modeGps: 'Digit2',
  modeAcro: 'Digit3',
  cycleCamera: 'KeyC',
  resetFlight: 'KeyR',
  pause: 'Escape',
  fireGun: 'KeyF',
  fireMissile: 'KeyG',
  fireFlare: 'KeyV',
};

export const KEY_ACTION_ORDER: KeyAction[] = [
  'pitchForward',
  'pitchBack',
  'rollLeft',
  'rollRight',
  'yawLeft',
  'yawRight',
  'throttleUp',
  'throttleDown',
  'modeAngle',
  'modeGps',
  'modeAcro',
  'cycleCamera',
  'resetFlight',
  'pause',
  'fireGun',
  'fireMissile',
  'fireFlare',
];

export const KEY_ACTION_LABELS: Record<KeyAction, string> = {
  pitchForward: 'Pitch Forward',
  pitchBack: 'Pitch Back',
  rollLeft: 'Roll Left',
  rollRight: 'Roll Right',
  yawLeft: 'Yaw Left',
  yawRight: 'Yaw Right',
  throttleUp: 'Throttle Up',
  throttleDown: 'Throttle Down',
  modeAngle: 'Mode: Angle',
  modeGps: 'Mode: GPS-Assist',
  modeAcro: 'Mode: Acro',
  cycleCamera: 'Cycle Camera',
  resetFlight: 'Reset Drone',
  pause: 'Pause Menu',
  fireGun: 'Combat: Fire Gun',
  fireMissile: 'Combat: Missile',
  fireFlare: 'Combat: Flare',
};

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Space') return 'SPACE';
  if (code === 'ShiftLeft') return 'L-SHIFT';
  if (code === 'ShiftRight') return 'R-SHIFT';
  if (code === 'ControlLeft') return 'L-CTRL';
  if (code === 'ControlRight') return 'R-CTRL';
  if (code === 'AltLeft') return 'L-ALT';
  if (code === 'AltRight') return 'R-ALT';
  if (code === 'Escape') return 'ESC';
  if (code === 'ArrowUp') return 'UP';
  if (code === 'ArrowDown') return 'DOWN';
  if (code === 'ArrowLeft') return 'LEFT';
  if (code === 'ArrowRight') return 'RIGHT';
  return code.toUpperCase();
}

export type GraphicsPreset = 'low' | 'medium' | 'high';
export type ForestDensity = 'sparse' | 'standard' | 'dense';
export type TimeOfDay = 'dawn' | 'midday' | 'dusk';
export type TouchControlsSetting = 'auto' | 'on' | 'off';

export interface AppSettings {
  cameraUptiltDeg: number;
  fovDeg: number;
  speedFovEnabled: boolean;
  speedFovMaxDeg: number;
  rcRate: number;
  superRate: number;
  expo: number;
  keyboardSmoothing: number;
  mode: FlightMode;
  gamepadCenterHover: boolean;
  gamepadDeadzone: number;
  gamepadExpo: number;
  keybinds: KeyBindings;
  graphicsPreset: GraphicsPreset;
  pixelRatioCap: number;
  fogDistanceM: number;
  masterVolume: number;
  effectsVolume: number;
  hintTier: HintTier;
  audioMuted: boolean;
  minimapRotating: boolean;
  freeFlightForestDensity: ForestDensity;
  freeFlightTimeOfDay: TimeOfDay;
  touchControls: TouchControlsSetting;
  /** 0..1: share of roll mixed into yaw in Angle/GPS modes so banking turns the nose. */
  turnAssist: number;
  /** Tilt-to-steer (touch devices): replaces the right stick when enabled. */
  gyroEnabled: boolean;
  gyroSensitivity: number; // 0.3..3
  gyroDeadzone: number; // 0..0.3 of full deflection
  gyroInvertPitch: boolean;
  gyroSmoothing: number; // 0..1
}

export const DEFAULT_SETTINGS: AppSettings = {
  cameraUptiltDeg: 25,
  fovDeg: 95,
  speedFovEnabled: true,
  speedFovMaxDeg: 18,
  rcRate: 1.0,
  superRate: 0.7,
  expo: 0.25,
  keyboardSmoothing: 1.0,
  mode: 0,
  gamepadCenterHover: true,
  gamepadDeadzone: 0.05,
  gamepadExpo: 0.25,
  keybinds: { ...DEFAULT_KEYBINDS },
  graphicsPreset: 'high',
  pixelRatioCap: 2.0,
  fogDistanceM: 700,
  masterVolume: 0.75,
  effectsVolume: 0.85,
  hintTier: 'circle',
  audioMuted: false,
  minimapRotating: false,
  freeFlightForestDensity: 'standard',
  freeFlightTimeOfDay: 'midday',
  touchControls: 'auto',
  turnAssist: 0.7,
  gyroEnabled: false,
  gyroSensitivity: 1,
  gyroDeadzone: 0.05,
  gyroInvertPitch: false,
  gyroSmoothing: 0.3,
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
  | { type: 'apply_upgrades'; json: string }
  | { type: 'spawn_enemies'; json: string }
  | { type: 'clear_enemies' }
  | { type: 'aim'; x: number; y: number; z: number }
  | { type: 'fire_gun'; x: number; y: number; z: number }
  | { type: 'fire_missile'; x: number; y: number; z: number }
  | { type: 'fire_flare' };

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
      /** Posted right after each 'state' while combat is active (wasm backend only). */
      type: 'combat';
      entities: Float64Array;
      events: string;
      lock: number[]; // [0 none|1 acquiring|2 locked, target_id, progress]
      weapon: number[]; // [heat, overheated, missiles_left, flares_left, missile_cd]
      outside: boolean;
    }
  | {
      type: 'error';
      message: string;
    };
