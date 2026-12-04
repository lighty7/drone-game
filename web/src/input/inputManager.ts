import * as THREE from 'three';
import {
  DEFAULT_KEYBINDS,
  type ControlInput,
  type FlightMode,
  type KeyBindings,
} from '../sim/protocol';

const BASE_ATTACK_TAU_S = 0.15;
const BASE_RELEASE_TAU_S = 0.08;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function applyDeadzone(raw: number, dz: number): number {
  const abs = Math.abs(raw);
  if (abs <= dz) return 0;
  return Math.sign(raw) * ((abs - dz) / Math.max(0.05, 1 - dz));
}

export function applyExpo(val: number, expo: number): number {
  const e = clamp(expo, 0, 0.95);
  return val * (1 - e) + val * val * val * e;
}

function expSmoothAxis(current: number, target: number, dt: number, smoothingScale: number): number {
  if (smoothingScale <= 0.05) {
    return target;
  }
  const attacking =
    Math.abs(target) > Math.abs(current) ||
    (target !== 0 && Math.sign(target) !== Math.sign(current));
  const tau = (attacking ? BASE_ATTACK_TAU_S : BASE_RELEASE_TAU_S) * smoothingScale;
  const alpha = 1 - Math.exp(-Math.max(0, dt) / Math.max(0.004, tau));
  const next = current + (target - current) * alpha;
  return Math.abs(next) < 1e-4 && target === 0 ? 0 : next;
}

export interface InputCallbacks {
  onModeChange: (mode: FlightMode) => void;
  onCameraCycle: () => void;
  onReset: () => void;
  onToggleSettings: () => void;
  onTogglePause: () => void;
  onFireMissile?: () => void;
  onFireFlare?: () => void;
}

export interface InputConfig {
  expo: number;
  keyboardSmoothing: number;
  gamepadCenterHover: boolean;
  gamepadDeadzone: number;
  gamepadExpo: number;
  keybinds: KeyBindings;
}

export interface GyroConfig {
  enabled: boolean;
  sensitivity: number;
  deadzone: number;
  invertPitch: boolean;
  smoothing: number;
}

export type GyroStatus = 'off' | 'pending' | 'live' | 'unavailable' | 'denied';

/** Tilt angle (rad) that maps to full stick deflection at sensitivity 1. */
const GYRO_FULL_RAD = (30 * Math.PI) / 180;
const GYRO_Q_BACK = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const GYRO_Z_AXIS = new THREE.Vector3(0, 0, 1);

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly callbacks: InputCallbacks;

  private kbPitch = 0;
  private kbRoll = 0;
  private kbYaw = 0;
  private kbThrottleStick = 0; // [-1, 1], 0 -> 0.5 hover

  private expo = 0.25;
  private keyboardSmoothing = 1.0;
  private gamepadCenterHover = true;
  private gamepadDeadzone = 0.05;
  private gamepadExpo = 0.25;
  private keybinds: KeyBindings = { ...DEFAULT_KEYBINDS };

  private flightActive = false;
  private captureMode = false;
  private activeSource: 'keyboard' | 'gamepad' | 'touch' = 'keyboard';
  // Raw touch stick values in [-1, 1] (up = positive for throttle/pitch)
  private touchYaw = 0;
  private touchThr = 0;
  private touchRoll = 0;
  private touchPitch = 0;
  private touchHeld = false;
  private lastGamepadButtons: boolean[] = [];

  // Combat inputs
  private combatActive = false;
  private mouseFire = false;
  private touchFire = false;
  private gpFire = false;

  // Gyro (deviceorientation) state
  private gyroCfg: GyroConfig = {
    enabled: false,
    sensitivity: 1,
    deadzone: 0.05,
    invertPitch: false,
    smoothing: 0.3,
  };
  private touchVisible = false;
  private gyroAttached = false;
  private gyroPermission: 'unknown' | 'granted' | 'denied' = 'unknown';
  private gyroNoSensor = false;
  private gyroHaveData = false;
  private gyroNeedsCalib = true;
  private gyroLastEventMs = 0;
  private readonly gyroQ = new THREE.Quaternion();
  private readonly gyroNeutralInv = new THREE.Quaternion();
  private readonly gyroRel = new THREE.Quaternion();
  private readonly gyroQs = new THREE.Quaternion();
  private readonly gyroEuler = new THREE.Euler();
  private readonly gyroVec = new THREE.Vector3();
  private gyroRawPitch = 0; // [-1,1] before smoothing
  private gyroRawRoll = 0;
  private gyroPitch = 0;
  private gyroRoll = 0;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointerdown', this.handleGestureForGyro, true);
    window.addEventListener('pointerdown', this.handleMouseDown);
    window.addEventListener('pointerup', this.handleMouseUp);
    window.addEventListener('pointercancel', this.handleMouseUp);
  }

  dispose(): void {
    window.removeEventListener('pointerdown', this.handleGestureForGyro, true);
    window.removeEventListener('pointerdown', this.handleMouseDown);
    window.removeEventListener('pointerup', this.handleMouseUp);
    window.removeEventListener('pointercancel', this.handleMouseUp);
    this.detachGyro();
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }

  setConfig(cfg: InputConfig): void {
    this.expo = clamp(cfg.expo, 0, 0.95);
    this.keyboardSmoothing = clamp(cfg.keyboardSmoothing, 0, 2.5);
    this.gamepadCenterHover = cfg.gamepadCenterHover;
    this.gamepadDeadzone = clamp(cfg.gamepadDeadzone, 0, 0.35);
    this.gamepadExpo = clamp(cfg.gamepadExpo, 0, 0.95);
    this.keybinds = { ...DEFAULT_KEYBINDS, ...cfg.keybinds };
  }

  setGyroConfig(cfg: GyroConfig): void {
    this.gyroCfg = {
      enabled: cfg.enabled,
      sensitivity: clamp(cfg.sensitivity, 0.3, 3),
      deadzone: clamp(cfg.deadzone, 0, 0.3),
      invertPitch: cfg.invertPitch,
      smoothing: clamp(cfg.smoothing, 0, 1),
    };
    this.refreshGyro();
  }

  /** Gyro only runs while the on-screen touch controls are visible. */
  setTouchVisible(visible: boolean): void {
    this.touchVisible = visible;
    this.refreshGyro();
  }

  /** Re-zero the neutral pose to wherever the device is held now. */
  recalibrateGyro(): void {
    this.gyroNeedsCalib = true;
  }

  getGyroStatus(): GyroStatus {
    if (!this.gyroCfg.enabled || !this.touchVisible) return 'off';
    if (this.gyroNoSensor || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return 'unavailable';
    }
    if (this.gyroPermission === 'denied') return 'denied';
    return this.gyroLive() ? 'live' : 'pending';
  }

  private gyroLive(): boolean {
    return (
      this.gyroCfg.enabled &&
      this.touchVisible &&
      this.gyroAttached &&
      !this.gyroNoSensor &&
      this.gyroHaveData &&
      !this.gyroNeedsCalib &&
      performance.now() - this.gyroLastEventMs < 500
    );
  }

  private refreshGyro(): void {
    const want = this.gyroCfg.enabled && this.touchVisible;
    if (want) {
      this.attachGyro(false);
    } else {
      this.detachGyro();
    }
  }

  private handleGestureForGyro = (): void => {
    if (
      this.gyroCfg.enabled &&
      this.touchVisible &&
      !this.gyroAttached &&
      this.gyroPermission !== 'denied' &&
      !this.gyroNoSensor
    ) {
      this.attachGyro(true);
    }
  };

  private attachGyro(fromGesture: boolean): void {
    if (this.gyroAttached || this.gyroNoSensor) return;
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      this.gyroNoSensor = true;
      return;
    }
    const DOE = (window as unknown as {
      DeviceOrientationEvent: { requestPermission?: () => Promise<string> };
    }).DeviceOrientationEvent;
    const begin = () => {
      if (this.gyroAttached) return;
      this.gyroPermission = 'granted';
      this.gyroAttached = true;
      this.gyroNeedsCalib = true;
      this.gyroHaveData = false;
      window.addEventListener('deviceorientation', this.handleOrientation);
    };
    if (typeof DOE.requestPermission === 'function') {
      // iOS-style permission: needs a user gesture.
      if (!fromGesture) return;
      try {
        DOE.requestPermission()
          .then((res) => {
            if (res === 'granted') {
              begin();
            } else {
              this.gyroPermission = 'denied';
            }
          })
          .catch(() => {
            this.gyroPermission = 'denied';
          });
      } catch {
        this.gyroPermission = 'denied';
      }
      return;
    }
    begin();
  }

  private detachGyro(): void {
    if (this.gyroAttached) {
      window.removeEventListener('deviceorientation', this.handleOrientation);
    }
    this.gyroAttached = false;
    this.gyroHaveData = false;
    this.gyroNeedsCalib = true;
    this.gyroRawPitch = 0;
    this.gyroRawRoll = 0;
    this.gyroPitch = 0;
    this.gyroRoll = 0;
  }

  private screenAngleRad(): number {
    let angle = 0;
    try {
      const so = typeof screen !== 'undefined' ? screen.orientation : undefined;
      if (so && typeof so.angle === 'number') {
        angle = so.angle;
      } else if (typeof (window as unknown as { orientation?: number }).orientation === 'number') {
        angle = (window as unknown as { orientation: number }).orientation;
      }
    } catch {
      angle = 0;
    }
    return (angle * Math.PI) / 180;
  }

  private handleOrientation = (e: DeviceOrientationEvent): void => {
    if (e.alpha === null && e.beta === null && e.gamma === null) {
      // Desktop browsers fire a null event when no sensor exists.
      if (!this.gyroHaveData) this.gyroNoSensor = true;
      return;
    }
    const d2r = Math.PI / 180;
    const alpha = (e.alpha ?? 0) * d2r;
    const beta = (e.beta ?? 0) * d2r;
    const gamma = (e.gamma ?? 0) * d2r;

    // Device -> world quaternion (same construction as three.js DeviceOrientationControls).
    this.gyroEuler.set(beta, alpha, -gamma, 'YXZ');
    this.gyroQ.setFromEuler(this.gyroEuler);
    this.gyroQ.multiply(GYRO_Q_BACK);
    this.gyroQ.multiply(this.gyroQs.setFromAxisAngle(GYRO_Z_AXIS, -this.screenAngleRad()));

    this.gyroLastEventMs = performance.now();
    this.gyroHaveData = true;
    if (this.gyroNeedsCalib) {
      this.gyroNeutralInv.copy(this.gyroQ).invert();
      this.gyroNeedsCalib = false;
      this.gyroRawPitch = 0;
      this.gyroRawRoll = 0;
      return;
    }

    // Rotation relative to the neutral pose, expressed in neutral screen axes
    // (x right, y up on screen, z toward the player). Reading tilt from rotated axes
    // avoids Euler gimbal flips of raw beta/gamma.
    this.gyroRel.copy(this.gyroNeutralInv).multiply(this.gyroQ);
    // Top edge tipping away from the player => nose down => forward pitch (+).
    const up = this.gyroVec.set(0, 1, 0).applyQuaternion(this.gyroRel);
    const pitchRad = Math.asin(clamp(-up.z, -1, 1));
    // Right edge dipping => roll right (+).
    const right = this.gyroVec.set(1, 0, 0).applyQuaternion(this.gyroRel);
    const rollRad = Math.asin(clamp(-right.y, -1, 1));

    const scale = this.gyroCfg.sensitivity / GYRO_FULL_RAD;
    this.gyroRawPitch = clamp(pitchRad * scale, -1, 1) * (this.gyroCfg.invertPitch ? -1 : 1);
    this.gyroRawRoll = clamp(rollRad * scale, -1, 1);
  };

  private sampleGyroAxes(dt: number): { roll: number; pitch: number } {
    const dz = this.gyroCfg.deadzone;
    const tp = applyDeadzone(this.gyroRawPitch, dz);
    const tr = applyDeadzone(this.gyroRawRoll, dz);
    const tau = 0.12 * this.gyroCfg.smoothing;
    const a = tau <= 0.002 ? 1 : 1 - Math.exp(-Math.max(0, dt) / tau);
    this.gyroPitch += (tp - this.gyroPitch) * a;
    this.gyroRoll += (tr - this.gyroRoll) * a;
    return { roll: this.gyroRoll, pitch: this.gyroPitch };
  }

  /** Combat mode: enables gun/missile/flare inputs. */
  setCombatActive(active: boolean): void {
    this.combatActive = active;
    if (!active) {
      this.mouseFire = false;
      this.touchFire = false;
      this.gpFire = false;
    }
  }

  setTouchFire(held: boolean): void {
    this.touchFire = held && this.combatActive;
  }

  /** True while any gun trigger (key, left mouse, gamepad R2, touch FIRE) is held. */
  getFireHeld(): boolean {
    if (!this.combatActive || !this.flightActive) return false;
    return (
      this.keys.has(this.keybinds.fireGun) || this.mouseFire || this.touchFire || this.gpFire
    );
  }

  triggerMissile(): void {
    if (this.combatActive && this.flightActive) this.callbacks.onFireMissile?.();
  }

  triggerFlare(): void {
    if (this.combatActive && this.flightActive) this.callbacks.onFireFlare?.();
  }

  private handleMouseDown = (e: PointerEvent): void => {
    if (!this.combatActive || !this.flightActive || this.captureMode) return;
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const t = e.target;
    if (
      t instanceof Element &&
      t.closest('button, input, select, textarea, a, [role="dialog"], .modal-backdrop, .touch-root')
    ) {
      return;
    }
    this.mouseFire = true;
  };

  private handleMouseUp = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.mouseFire = false;
  };

  setFlightActive(active: boolean): void {
    this.flightActive = active;
    if (!active) {
      this.mouseFire = false;
      this.touchFire = false;
      this.gpFire = false;
      this.keys.clear();
      this.kbPitch = 0;
      this.kbRoll = 0;
      this.kbYaw = 0;
      this.kbThrottleStick = 0;
      this.clearTouch();
    }
  }

  /** Raw stick deflections [-1,1]; `held` true while any stick has a finger on it. */
  setTouchAxes(yaw: number, throttle: number, roll: number, pitch: number): void {
    if (!this.flightActive) {
      this.clearTouch();
      return;
    }
    this.touchYaw = clamp(yaw, -1, 1);
    this.touchThr = clamp(throttle, -1, 1);
    this.touchRoll = clamp(roll, -1, 1);
    this.touchPitch = clamp(pitch, -1, 1);
    this.touchHeld = true;
  }

  releaseTouch(): void {
    this.clearTouch();
  }

  triggerCameraCycle(): void {
    this.callbacks.onCameraCycle();
  }

  private clearTouch(): void {
    this.touchYaw = 0;
    this.touchThr = 0;
    this.touchRoll = 0;
    this.touchPitch = 0;
    this.touchHeld = false;
  }

  setCaptureMode(capturing: boolean): void {
    this.captureMode = capturing;
  }

  getActiveSource(): 'keyboard' | 'gamepad' | 'touch' {
    return this.activeSource;
  }

  private isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private handleBlur = (): void => {
    this.keys.clear();
    this.mouseFire = false;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.captureMode) return;
    if (this.isTypingTarget(e.target)) return;

    if (!this.flightActive) {
      return;
    }

    if (
      e.code === 'Space' ||
      e.code === 'Tab' ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    this.keys.add(e.code);

    if (e.repeat) return;

    if (e.code === this.keybinds.modeAngle) {
      this.callbacks.onModeChange(0);
    } else if (e.code === this.keybinds.modeGps) {
      this.callbacks.onModeChange(1);
    } else if (e.code === this.keybinds.modeAcro) {
      this.callbacks.onModeChange(2);
    } else if (e.code === this.keybinds.cycleCamera) {
      this.callbacks.onCameraCycle();
    } else if (e.code === this.keybinds.resetFlight) {
      this.callbacks.onReset();
    } else if (e.code === this.keybinds.fireMissile) {
      this.triggerMissile();
    } else if (e.code === this.keybinds.fireFlare) {
      this.triggerFlare();
    } else if (e.code === this.keybinds.pause || e.code === 'Escape') {
      this.callbacks.onTogglePause();
    } else if (e.code === 'Tab') {
      this.callbacks.onToggleSettings();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private axisFromKeys(posCodes: string[], negCodes: string[]): number {
    let pos = false;
    let neg = false;
    for (const c of posCodes) {
      if (this.keys.has(c)) pos = true;
    }
    for (const c of negCodes) {
      if (this.keys.has(c)) neg = true;
    }
    if (pos === neg) return 0;
    return pos ? 1 : -1;
  }

  private sampleGamepad(): ControlInput | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const candidate = pads[i];
      if (candidate && candidate.connected) {
        pad = candidate;
        break;
      }
    }
    if (!pad || pad.axes.length < 4) return null;

    const btns = pad.buttons.map((b) => b.pressed);
    const pressedNow = (idx: number) => Boolean(btns[idx] && !this.lastGamepadButtons[idx]);
    if (this.flightActive) {
      if (pressedNow(3)) this.callbacks.onCameraCycle();
      if (pressedNow(9)) this.callbacks.onTogglePause();
      if (pressedNow(8)) this.callbacks.onReset();
      if (pressedNow(6) || pressedNow(5)) this.triggerMissile();
      if (pressedNow(1)) this.triggerFlare();
      this.gpFire = this.combatActive && Boolean(btns[7]);
    } else {
      this.gpFire = false;
    }
    this.lastGamepadButtons = btns;

    if (!this.flightActive) return null;

    // Mode 2 mapping: Left X = Yaw, Left Y = Throttle, Right X = Roll, Right Y = Pitch
    const rawYaw = applyDeadzone(pad.axes[0] ?? 0, this.gamepadDeadzone);
    const rawThr = applyDeadzone(-(pad.axes[1] ?? 0), this.gamepadDeadzone);
    const rawRoll = applyDeadzone(pad.axes[2] ?? 0, this.gamepadDeadzone);
    const rawPitch = applyDeadzone(-(pad.axes[3] ?? 0), this.gamepadDeadzone);

    const hasMotion =
      Math.abs(rawYaw) > 0 ||
      Math.abs(rawThr) > 0 ||
      Math.abs(rawRoll) > 0 ||
      Math.abs(rawPitch) > 0;

    if (!hasMotion && this.activeSource !== 'gamepad') {
      return null;
    }

    if (hasMotion) {
      this.activeSource = 'gamepad';
    }

    const roll = clamp(applyExpo(rawRoll, this.gamepadExpo), -1, 1);
    const pitch = clamp(applyExpo(rawPitch, this.gamepadExpo), -1, 1);
    const yaw = clamp(applyExpo(rawYaw, this.gamepadExpo), -1, 1);

    let throttle: number;
    if (this.gamepadCenterHover) {
      throttle = clamp(0.5 + 0.5 * applyExpo(rawThr, this.gamepadExpo), 0, 1);
    } else {
      const norm = clamp((rawThr + 1) * 0.5, 0, 1);
      throttle = norm;
    }

    return { throttle, roll, pitch, yaw };
  }

  sample(dt: number): ControlInput {
    if (!this.flightActive) {
      this.sampleGamepad();
      return { throttle: 0.5, roll: 0, pitch: 0, yaw: 0 };
    }

    const boundCodes = new Set(Object.values(this.keybinds));
    const pitchFwd = [this.keybinds.pitchForward, ...(boundCodes.has('ArrowUp') ? [] : ['ArrowUp'])];
    const pitchBack = [this.keybinds.pitchBack, ...(boundCodes.has('ArrowDown') ? [] : ['ArrowDown'])];
    const rollLeft = [this.keybinds.rollLeft];
    const rollRight = [this.keybinds.rollRight];
    const yawLeft = [this.keybinds.yawLeft, ...(boundCodes.has('ArrowLeft') ? [] : ['ArrowLeft'])];
    const yawRight = [this.keybinds.yawRight, ...(boundCodes.has('ArrowRight') ? [] : ['ArrowRight'])];
    const thrUp = [this.keybinds.throttleUp];
    const thrDown = [
      this.keybinds.throttleDown,
      ...(this.keybinds.throttleDown === 'ShiftLeft' && !boundCodes.has('ShiftRight')
        ? ['ShiftRight']
        : []),
    ];

    const targetPitch = this.axisFromKeys(pitchFwd, pitchBack);
    const targetRoll = this.axisFromKeys(rollRight, rollLeft);
    const targetYaw = this.axisFromKeys(yawRight, yawLeft);
    const targetThr = this.axisFromKeys(thrUp, thrDown);

    const anyKeyboardAxis =
      targetPitch !== 0 || targetRoll !== 0 || targetYaw !== 0 || targetThr !== 0;

    if (anyKeyboardAxis) {
      this.activeSource = 'keyboard';
    }

    this.kbPitch = expSmoothAxis(this.kbPitch, targetPitch, dt, this.keyboardSmoothing);
    this.kbRoll = expSmoothAxis(this.kbRoll, targetRoll, dt, this.keyboardSmoothing);
    this.kbYaw = expSmoothAxis(this.kbYaw, targetYaw, dt, this.keyboardSmoothing);
    this.kbThrottleStick = expSmoothAxis(
      this.kbThrottleStick,
      targetThr,
      dt,
      this.keyboardSmoothing,
    );

    const gp = this.sampleGamepad();
    const gyroLive = this.gyroLive();
    if ((this.touchHeld || gyroLive) && !anyKeyboardAxis) {
      this.activeSource = 'touch';
      let rollIn = this.touchRoll;
      let pitchIn = this.touchPitch;
      if (gyroLive) {
        const g = this.sampleGyroAxes(dt);
        rollIn = g.roll;
        pitchIn = g.pitch;
      }
      return {
        throttle: clamp(0.5 + 0.5 * applyExpo(this.touchThr, this.expo), 0, 1),
        roll: clamp(applyExpo(rollIn, this.expo), -1, 1),
        pitch: clamp(applyExpo(pitchIn, this.expo), -1, 1),
        yaw: clamp(applyExpo(this.touchYaw, this.expo), -1, 1),
      };
    }
    if (this.activeSource === 'touch') this.activeSource = 'keyboard';
    if (gp && !anyKeyboardAxis && this.activeSource === 'gamepad') {
      return gp;
    }

    return {
      throttle: clamp(0.5 + 0.5 * applyExpo(this.kbThrottleStick, this.expo), 0, 1),
      roll: clamp(this.kbRoll, -1, 1),
      pitch: clamp(this.kbPitch, -1, 1),
      yaw: clamp(this.kbYaw, -1, 1),
    };
  }
}
