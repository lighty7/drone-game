import type { ControlInput, FlightMode } from '../sim/protocol';

const ATTACK_TAU_S = 0.15;
const RELEASE_TAU_S = 0.08;
const GAMEPAD_DEADZONE = 0.05;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function applyDeadzone(raw: number, dz = GAMEPAD_DEADZONE): number {
  const abs = Math.abs(raw);
  if (abs <= dz) return 0;
  return Math.sign(raw) * ((abs - dz) / (1 - dz));
}

export function applyExpo(val: number, expo: number): number {
  const e = clamp(expo, 0, 0.95);
  return val * (1 - e) + val * val * val * e;
}

function expSmoothAxis(current: number, target: number, dt: number): number {
  const attacking =
    Math.abs(target) > Math.abs(current) ||
    (target !== 0 && Math.sign(target) !== Math.sign(current));
  const tau = attacking ? ATTACK_TAU_S : RELEASE_TAU_S;
  const alpha = 1 - Math.exp(-Math.max(0, dt) / tau);
  const next = current + (target - current) * alpha;
  return Math.abs(next) < 1e-4 && target === 0 ? 0 : next;
}

export interface InputCallbacks {
  onModeChange: (mode: FlightMode) => void;
  onCameraCycle: () => void;
  onReset: () => void;
  onToggleSettings: () => void;
}

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly callbacks: InputCallbacks;

  private kbPitch = 0;
  private kbRoll = 0;
  private kbYaw = 0;
  private kbThrottleStick = 0; // [-1, 1], 0 -> 0.5 hover

  private expo = 0.25;
  private gamepadCenterHover = true;
  private activeSource: 'keyboard' | 'gamepad' = 'keyboard';
  private lastGamepadButtons: boolean[] = [];

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
  }

  setConfig(expo: number, gamepadCenterHover: boolean): void {
    this.expo = clamp(expo, 0, 0.95);
    this.gamepadCenterHover = gamepadCenterHover;
  }

  getActiveSource(): 'keyboard' | 'gamepad' {
    return this.activeSource;
  }

  private isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private handleBlur = (): void => {
    this.keys.clear();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.isTypingTarget(e.target)) return;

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

    switch (e.code) {
      case 'Digit1':
        this.callbacks.onModeChange(0);
        break;
      case 'Digit2':
        this.callbacks.onModeChange(1);
        break;
      case 'Digit3':
        this.callbacks.onModeChange(2);
        break;
      case 'KeyC':
        this.callbacks.onCameraCycle();
        break;
      case 'KeyR':
        this.callbacks.onReset();
        break;
      case 'Tab':
      case 'Escape':
        this.callbacks.onToggleSettings();
        break;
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

    // Button edges on gamepad (Start/Select/Y/X style helpers)
    const btns = pad.buttons.map((b) => b.pressed);
    const pressedNow = (idx: number) => Boolean(btns[idx] && !this.lastGamepadButtons[idx]);
    if (pressedNow(3)) this.callbacks.onCameraCycle();
    if (pressedNow(9)) this.callbacks.onToggleSettings();
    if (pressedNow(8)) this.callbacks.onReset();
    this.lastGamepadButtons = btns;

    // Mode 2 mapping: Left X = Yaw, Left Y = Throttle, Right X = Roll, Right Y = Pitch
    const rawYaw = applyDeadzone(pad.axes[0] ?? 0);
    const rawThr = applyDeadzone(-(pad.axes[1] ?? 0));
    const rawRoll = applyDeadzone(pad.axes[2] ?? 0);
    const rawPitch = applyDeadzone(-(pad.axes[3] ?? 0));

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

    const roll = clamp(applyExpo(rawRoll, this.expo), -1, 1);
    const pitch = clamp(applyExpo(rawPitch, this.expo), -1, 1);
    const yaw = clamp(applyExpo(rawYaw, this.expo), -1, 1);

    let throttle: number;
    if (this.gamepadCenterHover) {
      throttle = clamp(0.5 + 0.5 * applyExpo(rawThr, this.expo), 0, 1);
    } else {
      const norm = clamp((rawThr + 1) * 0.5, 0, 1);
      throttle = norm;
    }

    return { throttle, roll, pitch, yaw };
  }

  sample(dt: number): ControlInput {
    const targetPitch = this.axisFromKeys(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);
    const targetRoll = this.axisFromKeys(['KeyD'], ['KeyA']);
    const targetYaw = this.axisFromKeys(['KeyE', 'ArrowRight'], ['KeyQ', 'ArrowLeft']);
    const targetThr = this.axisFromKeys(['Space'], ['ShiftLeft', 'ShiftRight']);

    const anyKeyboardAxis =
      targetPitch !== 0 || targetRoll !== 0 || targetYaw !== 0 || targetThr !== 0;

    if (anyKeyboardAxis) {
      this.activeSource = 'keyboard';
    }

    this.kbPitch = expSmoothAxis(this.kbPitch, targetPitch, dt);
    this.kbRoll = expSmoothAxis(this.kbRoll, targetRoll, dt);
    this.kbYaw = expSmoothAxis(this.kbYaw, targetYaw, dt);
    this.kbThrottleStick = expSmoothAxis(this.kbThrottleStick, targetThr, dt);

    const gp = this.sampleGamepad();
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
