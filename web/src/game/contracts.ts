import {
  HINT_MULTIPLIERS,
  type ControlInput,
  type HintTier,
  type TargetZone,
} from '../sim/protocol';
import { mulberry32, type PadSite, type WorldMeta } from './world';

export const PAD_CAPTURE_RADIUS_M = 4.0;
export const PAD_MAX_SPEED_MS = 1.5;
export const PAD_HOLD_REQUIRED_S = 1.5;

export type GamePhase =
  | 'loading'
  | 'title'
  | 'board'
  | 'briefing'
  | 'fly_pickup'
  | 'fly_delivery'
  | 'delivered'
  | 'failed'
  | 'free_flight'
  | 'combat'
  | 'combat_over';

export interface SearchCircle {
  x: number;
  y: number;
  radiusM: number;
}

export interface FragilitySpec {
  tier: 'FRAGILE' | 'STANDARD' | 'RUGGED';
  maxImpactSpeedMs: number;
  maxDamagePct: number;
}

export interface ContractSpec {
  id: string;
  title: string;
  cargoName: string;
  pickupPad: PadSite;
  deliveryPad: PadSite;
  routeDistM: number;
  payloadMassKg: number;
  fragility: FragilitySpec;
  deadlineSec: number;
  payCredits: number;
  pickupCircle: SearchCircle;
  deliveryCircle: SearchCircle;
}

export interface ContractResult {
  version: 1;
  timestampIso: string;
  worldSeed: number;
  contractId: string;
  contractTitle: string;
  outcome: 'DELIVERED' | 'FAILED';
  failureReason: string | null;
  timeSec: number;
  deadlineSec: number;
  energyUsedWh: number;
  damagePct: number;
  smoothnessRms: number;
  pickupAccuracyM: number | null;
  deliveryAccuracyM: number | null;
  landingAccuracyM: number | null;
  hintTier: HintTier;
  hintMultiplier: number;
  baseScore: number;
  finalScore: number;
  payoutCredits: number;
  payloadMassKg: number;
  routeDistM: number;
}

export function bearingDeg(fromX: number, fromY: number, toX: number, toY: number): number {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

export function wrapAngleDeg(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

/**
 * Rounded human-readable distance band (never exact).
 */
export function formatDistanceBand(distM: number): string {
  if (!Number.isFinite(distM)) return 'unknown';
  if (distM < 15) return 'under 15 m';
  if (distM < 30) return 'under 30 m';
  if (distM < 60) return 'under 60 m';
  if (distM < 100) return 'under 100 m';
  const rounded = Math.round(distM / 50) * 50;
  return `about ${Math.max(100, rounded)} m`;
}

function makeSearchCircle(pad: PadSite, rng: () => number): SearchCircle {
  const radiusM = Math.round(80 + rng() * 70); // [80, 150] m
  const offsetDist = radiusM * (0.22 + rng() * 0.42);
  const offsetAng = rng() * Math.PI * 2;
  return {
    x: pad.x + Math.cos(offsetAng) * offsetDist,
    y: pad.y + Math.sin(offsetAng) * offsetDist,
    radiusM,
  };
}

const CONTRACT_TEMPLATES: Array<{ title: string; cargo: string }> = [
  { title: 'MED-EVAC SERUM', cargo: 'Cryo Medical Kit' },
  { title: 'GRID RELAY CORE', cargo: 'Avionics Module' },
  { title: 'HYDRO SAMPLE', cargo: 'Sealed Sensor Pod' },
  { title: 'EMERGENCY RATIONS', cargo: 'Field Supply Crate' },
  { title: 'OPTIC CALIBRATOR', cargo: 'Precision Gimbal' },
  { title: 'SOLAR CELL PACK', cargo: 'Power Array Unit' },
];

export function generateContractsForWorld(meta: WorldMeta, batchIndex = 0): ContractSpec[] {
  const rng = mulberry32((meta.seed ^ ((batchIndex + 1) * 2654435761)) >>> 0);
  const pads = meta.pads;

  interface PadPair {
    pickup: PadSite;
    delivery: PadSite;
    dist: number;
  }

  const validPairs: PadPair[] = [];
  for (let i = 0; i < pads.length; i++) {
    for (let j = 0; j < pads.length; j++) {
      if (i === j) continue;
      const d = Math.hypot(pads[i].x - pads[j].x, pads[i].y - pads[j].y);
      if (d >= 300 && d <= 700) {
        validPairs.push({ pickup: pads[i], delivery: pads[j], dist: d });
      }
    }
  }

  // Fallback if a custom seed produced slightly out-of-band distances
  if (validPairs.length < 3) {
    for (let i = 0; i < pads.length; i++) {
      for (let j = 0; j < pads.length; j++) {
        if (i === j) continue;
        const d = Math.hypot(pads[i].x - pads[j].x, pads[i].y - pads[j].y);
        if (d >= 220 && d <= 780 && !validPairs.some((p) => p.pickup.id === pads[i].id && p.delivery.id === pads[j].id)) {
          validPairs.push({ pickup: pads[i], delivery: pads[j], dist: d });
        }
      }
    }
  }

  // Deterministic Fisher-Yates shuffle
  for (let i = validPairs.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = validPairs[i];
    validPairs[i] = validPairs[j];
    validPairs[j] = tmp;
  }

  const chosen: PadPair[] = [];
  for (const pair of validPairs) {
    if (chosen.length >= 3) break;
    const duplicate = chosen.some(
      (c) => c.pickup.id === pair.pickup.id && c.delivery.id === pair.delivery.id,
    );
    if (!duplicate) chosen.push(pair);
  }

  const fragilityProfiles: FragilitySpec[] = [
    { tier: 'FRAGILE', maxImpactSpeedMs: 2.4, maxDamagePct: 15 },
    { tier: 'STANDARD', maxImpactSpeedMs: 3.4, maxDamagePct: 30 },
    { tier: 'RUGGED', maxImpactSpeedMs: 4.5, maxDamagePct: 50 },
  ];

  const tplOffset = Math.floor(rng() * CONTRACT_TEMPLATES.length);

  return chosen.map((pair, idx) => {
    const tpl = CONTRACT_TEMPLATES[(tplOffset + idx * 2) % CONTRACT_TEMPLATES.length];
    const fragBase = fragilityProfiles[(idx + Math.floor(rng() * 3)) % fragilityProfiles.length];
    const payloadMassKg = Math.round((0.3 + rng() * 1.7) * 10) / 10; // [0.3, 2.0] kg
    const distFromOrigin = Math.hypot(pair.pickup.x, pair.pickup.y);
    const totalFlightM = distFromOrigin + pair.dist;
    const deadlineSec = Math.round((95 + totalFlightM / 7.2) / 5) * 5;

    const fragBonus = fragBase.tier === 'FRAGILE' ? 1.35 : fragBase.tier === 'STANDARD' ? 1.1 : 1.0;
    const massBonus = 1 + payloadMassKg * 0.18;
    const payCredits = Math.round((240 + pair.dist * 0.85) * fragBonus * massBonus / 10) * 10;

    return {
      id: `C-${meta.seed}-${batchIndex}-${idx + 1}`,
      title: tpl.title,
      cargoName: tpl.cargo,
      pickupPad: pair.pickup,
      deliveryPad: pair.delivery,
      routeDistM: Math.round(pair.dist),
      payloadMassKg,
      fragility: {
        tier: fragBase.tier,
        maxImpactSpeedMs: fragBase.maxImpactSpeedMs,
        maxDamagePct: fragBase.maxDamagePct,
      },
      deadlineSec,
      payCredits,
      pickupCircle: makeSearchCircle(pair.pickup, rng),
      deliveryCircle: makeSearchCircle(pair.delivery, rng),
    };
  });
}

export function getActiveObjective(
  phase: GamePhase,
  contract: ContractSpec | null,
): { pad: PadSite; circle: SearchCircle; verb: 'PICKUP' | 'DELIVER' } | null {
  if (!contract) return null;
  if (phase === 'fly_pickup') {
    return { pad: contract.pickupPad, circle: contract.pickupCircle, verb: 'PICKUP' };
  }
  if (phase === 'fly_delivery') {
    return { pad: contract.deliveryPad, circle: contract.deliveryCircle, verb: 'DELIVER' };
  }
  return null;
}

export function buildTargetZone(
  phase: GamePhase,
  contract: ContractSpec | null,
  hintTier: HintTier,
): TargetZone | null {
  const obj = getActiveObjective(phase, contract);
  if (!obj) return null;
  return {
    x: obj.circle.x,
    y: obj.circle.y,
    radiusM: obj.circle.radiusM,
    label: obj.verb,
    showCircle: hintTier !== 'off',
    showExactLine: hintTier === 'circle_line',
    exactPadX: obj.pad.x,
    exactPadY: obj.pad.y,
  };
}

export class FlightMetricsTracker {
  private startBatteryWh = 55;
  private startSet = false;
  private elapsedSec = 0;
  private holdSec = 0;
  private prevInput: ControlInput | null = null;
  private sampleAccumSec = 0;
  private inputDeltaSqSum = 0;
  private inputDeltaSamples = 0;
  private pickupAccuracyM: number | null = null;
  private deliveryAccuracyM: number | null = null;

  reset(initialBatteryWh = 55): void {
    this.startBatteryWh = initialBatteryWh;
    this.startSet = false;
    this.elapsedSec = 0;
    this.holdSec = 0;
    this.prevInput = null;
    this.sampleAccumSec = 0;
    this.inputDeltaSqSum = 0;
    this.inputDeltaSamples = 0;
    this.pickupAccuracyM = null;
    this.deliveryAccuracyM = null;
  }

  captureStartBattery(batteryWh: number): void {
    if (!this.startSet && batteryWh > 0) {
      this.startBatteryWh = batteryWh;
      this.startSet = true;
    }
  }

  step(dt: number, input: ControlInput): void {
    this.elapsedSec += dt;
    this.sampleAccumSec += dt;
    if (this.sampleAccumSec >= 0.05) {
      this.sampleAccumSec -= 0.05;
      if (this.prevInput) {
        const dT = input.throttle - this.prevInput.throttle;
        const dR = input.roll - this.prevInput.roll;
        const dP = input.pitch - this.prevInput.pitch;
        const dY = input.yaw - this.prevInput.yaw;
        const meanSq = (dT * dT + dR * dR + dP * dP + dY * dY) * 0.25;
        this.inputDeltaSqSum += meanSq;
        this.inputDeltaSamples++;
      }
      this.prevInput = { ...input };
    }
  }

  updatePadHold(dt: number, onPad: boolean): number {
    if (onPad) {
      this.holdSec += dt;
    } else {
      this.holdSec = 0;
    }
    return this.holdSec;
  }

  resetHold(): void {
    this.holdSec = 0;
  }

  setPickupAccuracy(distM: number): void {
    this.pickupAccuracyM = distM;
  }

  setDeliveryAccuracy(distM: number): void {
    this.deliveryAccuracyM = distM;
  }

  getElapsedSec(): number {
    return this.elapsedSec;
  }

  getHoldSec(): number {
    return this.holdSec;
  }

  getSmoothnessRms(): number {
    if (this.inputDeltaSamples === 0) return 0;
    return Math.sqrt(this.inputDeltaSqSum / this.inputDeltaSamples);
  }

  finalizeResult(params: {
    worldSeed: number;
    contract: ContractSpec;
    outcome: 'DELIVERED' | 'FAILED';
    failureReason: string | null;
    endBatteryWh: number;
    damagePct: number;
    hintTier: HintTier;
  }): ContractResult {
    const energyUsedWh = Math.max(0, this.startBatteryWh - params.endBatteryWh);
    const smoothnessRms = this.getSmoothnessRms();
    const hintMultiplier = HINT_MULTIPLIERS[params.hintTier];

    let landingAccuracyM: number | null = null;
    if (this.pickupAccuracyM !== null && this.deliveryAccuracyM !== null) {
      landingAccuracyM = (this.pickupAccuracyM + this.deliveryAccuracyM) * 0.5;
    } else if (this.deliveryAccuracyM !== null) {
      landingAccuracyM = this.deliveryAccuracyM;
    } else if (this.pickupAccuracyM !== null) {
      landingAccuracyM = this.pickupAccuracyM;
    }

    let baseScore = 0;
    let finalScore = 0;
    let payoutCredits = 0;

    if (params.outcome === 'DELIVERED') {
      const timeRemaining = Math.max(0, params.contract.deadlineSec - this.elapsedSec);
      const timeBonus = Math.round(timeRemaining * 4);
      const accDist = landingAccuracyM ?? PAD_CAPTURE_RADIUS_M;
      const accuracyBonus = Math.round(Math.max(0, (PAD_CAPTURE_RADIUS_M - accDist) * 75));
      const smoothnessBonus = Math.round(Math.max(0, (0.25 - Math.min(0.25, smoothnessRms)) * 800));
      const damagePenalty = Math.round(params.damagePct * 8);
      const energyPenalty = Math.round(energyUsedWh * 3);

      baseScore = Math.max(
        100,
        params.contract.payCredits + timeBonus + accuracyBonus + smoothnessBonus - damagePenalty - energyPenalty,
      );
      finalScore = Math.round(baseScore * hintMultiplier);
      payoutCredits = Math.round(params.contract.payCredits * hintMultiplier);
    }

    return {
      version: 1,
      timestampIso: new Date().toISOString(),
      worldSeed: params.worldSeed,
      contractId: params.contract.id,
      contractTitle: params.contract.title,
      outcome: params.outcome,
      failureReason: params.failureReason,
      timeSec: Number(this.elapsedSec.toFixed(2)),
      deadlineSec: params.contract.deadlineSec,
      energyUsedWh: Number(energyUsedWh.toFixed(2)),
      damagePct: Number(params.damagePct.toFixed(1)),
      smoothnessRms: Number(smoothnessRms.toFixed(4)),
      pickupAccuracyM:
        this.pickupAccuracyM !== null ? Number(this.pickupAccuracyM.toFixed(2)) : null,
      deliveryAccuracyM:
        this.deliveryAccuracyM !== null ? Number(this.deliveryAccuracyM.toFixed(2)) : null,
      landingAccuracyM:
        landingAccuracyM !== null ? Number(landingAccuracyM.toFixed(2)) : null,
      hintTier: params.hintTier,
      hintMultiplier,
      baseScore,
      finalScore,
      payoutCredits,
      payloadMassKg: params.contract.payloadMassKg,
      routeDistM: params.contract.routeDistM,
    };
  }
}
