/** Combat-mode helpers: entity/event types, aim math, wave planning and scoring. */

export type Difficulty = 0 | 1 | 2;

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  0: 'EASY',
  1: 'NORMAL',
  2: 'HARD',
};

export const DIFFICULTY_SCORE_MULT: Record<Difficulty, number> = {
  0: 1,
  1: 1.5,
  2: 2,
};

export const ENTITY_STRIDE = 12;

export const ENT_ENEMY = 0;
export const ENT_BULLET = 1;
export const ENT_MISSILE = 2;
export const ENT_FLARE = 3;

export const FLAG_CHARGING = 1;
export const FLAG_TOKEN = 2;
export const FLAG_LOCKED = 4;

export interface CombatEvent {
  /** Event name (engine field `t`, normalized by parseEvents). */
  type: string;
  /** Enemy type (0 hunter, 1 courier) on kill events (engine field `type`). */
  enemyType?: number;
  step?: number;
  id?: number;
  x?: number;
  y?: number;
  z?: number;
  dmg?: number;
  hp?: number;
  src?: string;
  by?: string | number;
  enemy?: number;
  owner?: number;
  k?: number;
  launched?: boolean;
  [key: string]: unknown;
}

export interface EnemyView {
  id: number;
  /** 0 hunter, 1 courier */
  type: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  hp: number;
  state: number;
  flags: number;
}

export type LockState = 0 | 1 | 2;

export interface CombatHudMarker {
  id: number;
  type: number;
  /** Position as a fraction of the viewport (0..1), only meaningful when onScreen. */
  x: number;
  y: number;
  onScreen: boolean;
  /** Degrees clockwise from screen-up toward the target (for off-screen arrows). */
  angleDeg: number;
  distM: number;
  hp: number;
  charging: boolean;
  locked: boolean;
}

export interface CombatHudView {
  active: boolean;
  difficulty: Difficulty;
  wave: number;
  kills: number;
  score: number;
  enemiesAlive: number;
  /** Seconds left on the between-wave banner, or 0. */
  waveBannerSec: number;
  heat: number;
  overheated: boolean;
  missiles: number;
  flares: number;
  missileCdSec: number;
  lockState: LockState;
  lockProgress: number;
  lockTargetId: number;
  crosshair: { x: number; y: number; onScreen: boolean };
  markers: CombatHudMarker[];
  incoming: {
    active: boolean;
    onScreen: boolean;
    x: number;
    y: number;
    angleDeg: number;
    distM: number;
  };
  /** 0..1 red damage vignette strength. */
  hitFlash: number;
  /** 0..1 hit-marker flash on the crosshair. */
  hitMarker: number;
}

export const EMPTY_COMBAT_HUD: CombatHudView = {
  active: false,
  difficulty: 1,
  wave: 0,
  kills: 0,
  score: 0,
  enemiesAlive: 0,
  waveBannerSec: 0,
  heat: 0,
  overheated: false,
  missiles: 0,
  flares: 0,
  missileCdSec: 0,
  lockState: 0,
  lockProgress: 0,
  lockTargetId: 0,
  crosshair: { x: 0.5, y: 0.5, onScreen: true },
  markers: [],
  incoming: { active: false, onScreen: false, x: 0.5, y: 0.5, angleDeg: 0, distM: 0 },
  hitFlash: 0,
  hitMarker: 0,
};

export interface CombatResult {
  difficulty: Difficulty;
  kills: number;
  hunterKills: number;
  courierKills: number;
  score: number;
  wave: number;
  timeSec: number;
  reason: string;
  seed: number;
}

export function parseEvents(json: string): CombatEvent[] {
  if (!json || json.length < 3) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    // The engine tags events with `t` (name); kill events carry the enemy kind in `type`.
    return (parsed as Array<Record<string, unknown>>).map((raw) => {
      const name = typeof raw.t === 'string' ? raw.t : typeof raw.type === 'string' ? raw.type : '';
      const et = raw.type;
      const enemyType = et === 1 || et === 'courier' ? 1 : 0;
      return { ...raw, type: name, enemyType } as CombatEvent;
    });
  } catch {
    return [];
  }
}

/**
 * World-space (sim, Z-up) aim vector: drone body-forward pitched up by the FPV camera
 * uptilt about body Y, rotated by the body quaternion (qw,qx,qy,qz).
 */
export function aimVectorFromQuat(
  qw: number,
  qx: number,
  qy: number,
  qz: number,
  uptiltDeg: number,
  out: [number, number, number] = [1, 0, 0],
): [number, number, number] {
  const u = (uptiltDeg * Math.PI) / 180;
  const vx = Math.cos(u);
  const vz = Math.sin(u);
  // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)   (v.y = 0)
  const tx = 2 * (qy * vz - qz * 0);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * 0 - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = 0 + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
  const len = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= len;
  out[1] /= len;
  out[2] /= len;
  return out;
}

export function waveComposition(wave: number): { hunters: number; couriers: number } {
  const hunters = Math.min(6, 1 + Math.ceil(wave * 0.75));
  const couriers = wave % 2 === 0 ? 2 : 1;
  return { hunters, couriers };
}

/** Builds the spawn_enemies JSON for a wave on a ring around the player. */
export function planWave(
  wave: number,
  difficulty: Difficulty,
  px: number,
  py: number,
  pz: number,
  halfSizeM: number,
): string {
  const comp = waveComposition(wave);
  const total = comp.hunters + comp.couriers;
  const list: Array<{ type: string; x: number; y: number; z: number; difficulty: number }> = [];
  const phase0 = Math.random() * Math.PI * 2;
  const limit = Math.max(60, halfSizeM * 0.9);
  for (let i = 0; i < total; i++) {
    const isHunter = i < comp.hunters;
    const ang = phase0 + (i / total) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const dist = isHunter ? 170 + Math.random() * 90 : 130 + Math.random() * 90;
    const x = Math.max(-limit, Math.min(limit, px + Math.cos(ang) * dist));
    const y = Math.max(-limit, Math.min(limit, py + Math.sin(ang) * dist));
    const z = pz + 15 + Math.random() * 35;
    list.push({ type: isHunter ? 'hunter' : 'courier', x, y, z, difficulty });
  }
  return JSON.stringify(list);
}

export function killScore(type: number, difficulty: Difficulty): number {
  const base = type === 1 ? 150 : 100;
  return Math.round(base * DIFFICULTY_SCORE_MULT[difficulty]);
}
