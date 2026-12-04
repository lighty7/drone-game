import { STATE_IDX, STATE_LEN } from '../sim/protocol';
import type { BoxObstacle, TreeObstacle } from '../sim/obstacles';

const WORLD_SIZE_M = 1000;
const GRAVITY = 9.81;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Deterministic mock GameSim implementing CONTRACT.md so the client is
 * immediately playable when crates/game-wasm/pkg has not been built yet.
 * Frame: Z up, +X forward/east at yaw=0, +Y left/north at yaw=0.
 */
export class MockGameSim {
  private readonly fixedDt = 0.002;
  private seed = 1;
  private configJson = '';
  private stepCount = 0;

  // Vehicle physical parameters
  private baseMassKg = 1.15;
  private payloadMassKg = 0;
  private capacityWh = 55;
  private motorTau = 0.035;
  private cdABody = 0.09;
  private maxThrustRatio = 2.4;

  // Control & rates
  private mode = 0; // 0 angle, 1 gps_assist, 2 acro
  private rcRate = 1.0;
  private superRate = 0.7;
  private expo = 0.25;
  private inThrottle = 0.5;
  private inRoll = 0;
  private inPitch = 0;
  private inYaw = 0;
  private inputsLog: Array<[number, number, number, number, number, number]> = [];

  // Dynamic state
  private t = 0;
  private x = 0;
  private y = 0;
  private z = 0.25;
  private qw = 1;
  private qx = 0;
  private qy = 0;
  private qz = 0;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private wx = 0;
  private wy = 0;
  private wz = 0;
  private wMotors: [number, number, number, number] = [0, 0, 0, 0];
  private thrustN = 0;
  private powerW = 0;
  private batteryWh = 55;
  private damagePct = 0;
  private crashed = 0;
  private grounded = 1;
  private lastImpactSpeed = 0;

  // World data
  private trees: TreeObstacle[] = [];
  private boxes: BoxObstacle[] = [];
  private terrainPhaseA = 0;
  private terrainPhaseB = 0;

  constructor(configJson = '', seed = 1) {
    this.configJson = configJson;
    this.reset(seed);
  }

  static default_config(): string {
    return JSON.stringify({
      world_size_m: WORLD_SIZE_M,
      mass_kg: 1.15,
      capacity_wh: 55,
    });
  }

  dt(): number {
    return this.fixedDt;
  }

  reset(seed: number): void {
    this.seed = seed | 0;
    const rng = mulberry32(this.seed || 1);
    this.terrainPhaseA = rng() * Math.PI * 2;
    this.terrainPhaseB = rng() * Math.PI * 2;

    this.stepCount = 0;
    this.t = 0;
    this.x = 0;
    this.y = 0;
    this.z = this.sampleHeight(0, 0) + 0.22;
    // Start facing North (+Y) so heading = 000° at launch
    const halfYaw = Math.PI * 0.25; // +90 deg around Z turns +X to +Y
    this.qw = Math.cos(halfYaw);
    this.qx = 0;
    this.qy = 0;
    this.qz = Math.sin(halfYaw);
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.wx = 0;
    this.wy = 0;
    this.wz = 0;
    this.wMotors = [0, 0, 0, 0];
    this.thrustN = 0;
    this.powerW = 0;
    this.batteryWh = this.capacityWh;
    this.damagePct = 0;
    this.crashed = 0;
    this.grounded = 1;
    this.lastImpactSpeed = 0;
    this.inputsLog = [];

    this.generateObstacles(rng);
  }

  private sampleHeight(x: number, y: number): number {
    const r = Math.hypot(x, y);
    // Keep a level 22m launch pad at origin
    const padBlend = clamp((r - 16) / 28, 0, 1);
    const h =
      Math.sin(x * 0.011 + this.terrainPhaseA) * 9.5 +
      Math.cos(y * 0.013 + this.terrainPhaseB) * 8.5 +
      Math.sin((x + y) * 0.027) * 4.2 +
      Math.cos((x - y) * 0.0065) * 14.0;
    return h * padBlend;
  }

  private generateObstacles(rng: () => number): void {
    this.trees = [];
    this.boxes = [];

    // Generate buildings / delivery crates
    const boxCount = 34;
    for (let i = 0; i < boxCount; i++) {
      const dist = 42 + rng() * 390;
      const ang = rng() * Math.PI * 2;
      const x = Math.cos(ang) * dist;
      const y = Math.sin(ang) * dist;
      const sx = 5 + rng() * 14;
      const sy = 5 + rng() * 14;
      const sz = 4 + rng() * 18;
      const z = this.sampleHeight(x, y);
      this.boxes.push({
        x,
        y,
        z,
        sx,
        sy,
        sz,
        yaw: rng() * Math.PI,
      });
    }

    // Generate forest patches (trees)
    const treeCount = 180;
    for (let i = 0; i < treeCount; i++) {
      const dist = 28 + rng() * 430;
      const ang = rng() * Math.PI * 2;
      const x = Math.cos(ang) * dist;
      const y = Math.sin(ang) * dist;
      const height = 7 + rng() * 11;
      const canopyRadius = 2.0 + rng() * 2.2;
      const trunkRadius = 0.25 + rng() * 0.2;
      const trunkHeight = height * 0.35;
      const canopyHeight = height * 0.72;
      const z = this.sampleHeight(x, y);
      this.trees.push({
        x,
        y,
        z,
        trunkRadius,
        trunkHeight,
        canopyRadius,
        canopyHeight,
      });
    }
  }

  set_input(throttle: number, roll: number, pitch: number, yaw: number): void {
    const nt = clamp(throttle, 0, 1);
    const nr = clamp(roll, -1, 1);
    const np = clamp(pitch, -1, 1);
    const ny = clamp(yaw, -1, 1);
    if (
      nt !== this.inThrottle ||
      nr !== this.inRoll ||
      np !== this.inPitch ||
      ny !== this.inYaw
    ) {
      this.inThrottle = nt;
      this.inRoll = nr;
      this.inPitch = np;
      this.inYaw = ny;
      this.inputsLog.push([this.stepCount, nt, nr, np, ny, this.mode]);
    }
  }

  set_mode(mode: number): void {
    const m = mode === 1 ? 1 : mode === 2 ? 2 : 0;
    if (m !== this.mode) {
      this.mode = m;
      this.inputsLog.push([
        this.stepCount,
        this.inThrottle,
        this.inRoll,
        this.inPitch,
        this.inYaw,
        this.mode,
      ]);
    }
  }

  set_rates(rcRate: number, superRate: number, expo: number): void {
    this.rcRate = clamp(rcRate, 0.2, 3.0);
    this.superRate = clamp(superRate, 0, 0.95);
    this.expo = clamp(expo, 0, 0.95);
  }

  set_payload(massKg: number): void {
    this.payloadMassKg = Math.max(0, massKg);
  }

  apply_upgrades(json: string): void {
    try {
      const up = JSON.parse(json) as Record<string, unknown>;
      if (typeof up.mass === 'number') this.baseMassKg = Math.max(0.3, up.mass);
      if (typeof up.motor_tau === 'number') this.motorTau = clamp(up.motor_tau, 0.005, 0.2);
      if (typeof up.capacity_wh === 'number') {
        this.capacityWh = Math.max(5, up.capacity_wh);
        this.batteryWh = Math.min(this.batteryWh, this.capacityWh);
      }
      if (typeof up.cd_a_body === 'number') this.cdABody = Math.max(0.01, up.cd_a_body);
    } catch {
      // Ignore malformed upgrade JSON
    }
  }

  private applyBetaflightRate(stick: number): number {
    const absS = Math.abs(stick);
    const expoVal = stick * (Math.pow(absS, 3) * this.expo + (1 - this.expo));
    const maxRateRad = 3.5 * this.rcRate; // ~200 deg/s * rcRate
    const superFactor = 1 / Math.max(0.12, 1 - absS * this.superRate);
    return expoVal * maxRateRad * superFactor;
  }

  private getRollPitchFromQuat(): { roll: number; pitch: number } {
    const sinr = 2 * (this.qw * this.qx + this.qy * this.qz);
    const cosr = 1 - 2 * (this.qx * this.qx + this.qy * this.qy);
    const roll = Math.atan2(sinr, cosr);

    const sinp = 2 * (this.qw * this.qy - this.qz * this.qx);
    const pitch = Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);
    return { roll, pitch };
  }

  step(n: number): void {
    const dt = this.fixedDt;
    const totalMass = this.baseMassKg + this.payloadMassKg;
    const hoverThrust = totalMass * GRAVITY;
    const maxThrust = hoverThrust * this.maxThrustRatio;

    for (let i = 0; i < n; i++) {
      this.stepCount++;
      this.t += dt;

      if (this.crashed) {
        this.vx *= Math.exp(-dt * 4);
        this.vy *= Math.exp(-dt * 4);
        this.vz = Math.max(0, this.vz) - GRAVITY * dt;
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        this.z += this.vz * dt;
        const gz = this.sampleHeight(this.x, this.y);
        if (this.z <= gz + 0.15) {
          this.z = gz + 0.15;
          this.vz = 0;
          this.vx *= 0.85;
          this.vy *= 0.85;
          this.grounded = 1;
        }
        this.wMotors = [0, 0, 0, 0];
        this.thrustN = 0;
        this.powerW = 0;
        continue;
      }

      const batteryDead = this.batteryWh <= 0.01;
      const effectiveThrottle = batteryDead ? 0 : this.inThrottle;

      // Mode-dependent target angular rates
      let targetWx = 0;
      let targetWy = 0;
      let targetWz = -this.applyBetaflightRate(this.inYaw) * (this.mode === 2 ? 1.0 : 0.65);

      const { roll: curRoll, pitch: curPitch } = this.getRollPitchFromQuat();

      if (this.mode === 0) {
        // Angle mode: sticks command target roll/pitch up to 42 deg
        const maxAngle = (42 * Math.PI) / 180;
        const targetRoll = this.inRoll * maxAngle;
        const targetPitch = this.inPitch * maxAngle;
        targetWx = clamp((targetRoll - curRoll) * 7.5, -6, 6);
        targetWy = clamp((targetPitch - curPitch) * 7.5, -6, 6);
      } else if (this.mode === 1) {
        // GPS-assist: gentler angle limit + velocity damping when sticks neutral
        const maxAngle = (32 * Math.PI) / 180;
        let targetRoll = this.inRoll * maxAngle;
        let targetPitch = this.inPitch * maxAngle;

        if (Math.abs(this.inRoll) < 0.05 && Math.abs(this.inPitch) < 0.05 && !this.grounded) {
          // Compute body-local horizontal velocity error for position hold braking
          const qx = this.qx;
          const qy = this.qy;
          const qz = this.qz;
          const qw = this.qw;
          // Project world velocity onto body X (forward) and Y (left)
          const fx = 1 - 2 * (qy * qy + qz * qz);
          const fy = 2 * (qx * qy + qw * qz);
          const lx = 2 * (qx * qy - qw * qz);
          const ly = 1 - 2 * (qx * qx + qz * qz);
          const vFwd = this.vx * fx + this.vy * fy;
          const vLeft = this.vx * lx + this.vy * ly;
          targetPitch = clamp(-vFwd * 0.09, -0.38, 0.38);
          targetRoll = clamp(vLeft * 0.09, -0.38, 0.38);
        }

        targetWx = clamp((targetRoll - curRoll) * 6.5, -5, 5);
        targetWy = clamp((targetPitch - curPitch) * 6.5, -5, 5);
      } else {
        // Acro mode: direct rate control
        targetWx = this.applyBetaflightRate(this.inRoll);
        targetWy = this.applyBetaflightRate(this.inPitch);
      }

      // First-order rate tracking
      const rateAlpha = 1 - Math.exp(-dt / 0.032);
      this.wx += (targetWx - this.wx) * rateAlpha;
      this.wy += (targetWy - this.wy) * rateAlpha;
      this.wz += (targetWz - this.wz) * rateAlpha;

      // Integrate quaternion q_dot = 0.5 * q * [0, wx, wy, wz]
      const halfDt = 0.5 * dt;
      const dqw = (-this.qx * this.wx - this.qy * this.wy - this.qz * this.wz) * halfDt;
      const dqx = (this.qw * this.wx + this.qy * this.wz - this.qz * this.wy) * halfDt;
      const dqy = (this.qw * this.wy - this.qx * this.wz + this.qz * this.wx) * halfDt;
      const dqz = (this.qw * this.wz + this.qx * this.wy - this.qy * this.wx) * halfDt;
      this.qw += dqw;
      this.qx += dqx;
      this.qy += dqy;
      this.qz += dqz;
      const qNorm = Math.hypot(this.qw, this.qx, this.qy, this.qz) || 1;
      this.qw /= qNorm;
      this.qx /= qNorm;
      this.qy /= qNorm;
      this.qz /= qNorm;

      // Thrust curve: throttle 0.5 -> hoverThrust, 1.0 -> maxThrust
      let targetThrust = 0;
      if (effectiveThrottle <= 0.5) {
        targetThrust = (effectiveThrottle / 0.5) * hoverThrust;
      } else {
        targetThrust = hoverThrust + ((effectiveThrottle - 0.5) / 0.5) * (maxThrust - hoverThrust);
      }

      // GPS-assist altitude hold helper around 0.5 throttle
      if (this.mode === 1 && !batteryDead && Math.abs(effectiveThrottle - 0.5) < 0.06 && !this.grounded) {
        targetThrust = clamp(hoverThrust - this.vz * totalMass * 2.2, 0, maxThrust);
      }

      const motorAlpha = 1 - Math.exp(-dt / this.motorTau);
      this.thrustN += (targetThrust - this.thrustN) * motorAlpha;

      const baseMotorOmega = Math.sqrt(Math.max(0, this.thrustN / maxThrust)) * 1850;
      this.wMotors = [
        clamp(baseMotorOmega + (-this.wx + this.wy + this.wz) * 28, 0, 2200),
        clamp(baseMotorOmega + (-this.wx - this.wy - this.wz) * 28, 0, 2200),
        clamp(baseMotorOmega + (this.wx - this.wy + this.wz) * 28, 0, 2200),
        clamp(baseMotorOmega + (this.wx + this.wy - this.wz) * 28, 0, 2200),
      ];

      // Body +Z unit vector in world Z-up frame
      const ux = 2 * (this.qx * this.qz + this.qw * this.qy);
      const uy = 2 * (this.qy * this.qz - this.qw * this.qx);
      const uz = 1 - 2 * (this.qx * this.qx + this.qy * this.qy);

      // Aerodynamic quadratic drag
      const speed = Math.hypot(this.vx, this.vy, this.vz);
      const dragFactor = 0.5 * 1.225 * this.cdABody * speed;
      const ax = (this.thrustN * ux - dragFactor * this.vx) / totalMass;
      const ay = (this.thrustN * uy - dragFactor * this.vy) / totalMass;
      const az = (this.thrustN * uz - dragFactor * this.vz) / totalMass - GRAVITY;

      this.vx += ax * dt;
      this.vy += ay * dt;
      this.vz += az * dt;

      this.x = clamp(this.x + this.vx * dt, -WORLD_SIZE_M * 0.5, WORLD_SIZE_M * 0.5);
      this.y = clamp(this.y + this.vy * dt, -WORLD_SIZE_M * 0.5, WORLD_SIZE_M * 0.5);
      this.z += this.vz * dt;

      // Battery discharge
      const thrustNorm = this.thrustN / Math.max(0.01, hoverThrust);
      this.powerW = 14 + 210 * Math.pow(thrustNorm, 1.55);
      this.batteryWh = Math.max(0, this.batteryWh - (this.powerW * dt) / 3600);

      // Ground contact & crash detection
      const gz = this.sampleHeight(this.x, this.y);
      const droneMinZ = gz + 0.2;
      if (this.z <= droneMinZ) {
        const impactSpeed = Math.hypot(this.vx, this.vy, Math.min(0, this.vz));
        if (this.vz < -0.5) {
          this.lastImpactSpeed = impactSpeed;
        }
        const tiltRad = Math.acos(clamp(uz, -1, 1));
        if (impactSpeed > 6.5 || (tiltRad > 1.05 && impactSpeed > 2.0)) {
          this.damagePct = clamp(this.damagePct + impactSpeed * 12, 0, 100);
          if (this.damagePct >= 100 || impactSpeed > 8.5 || tiltRad > 1.25) {
            this.crashed = 1;
          }
        }
        this.z = droneMinZ;
        if (this.vz < 0) this.vz = 0;
        this.vx *= Math.exp(-dt * 10);
        this.vy *= Math.exp(-dt * 10);
        this.grounded = 1;
      } else {
        this.grounded = 0;
      }

      // Simple obstacle collision check
      this.checkObstacleCollisions(dt);
    }
  }

  private checkObstacleCollisions(_dt: number): void {
    const droneR = 0.35;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (this.z < b.z || this.z > b.z + b.sz + droneR) continue;
      // Rotate delta into box local XY
      const dx = this.x - b.x;
      const dy = this.y - b.y;
      const c = Math.cos(-b.yaw);
      const s = Math.sin(-b.yaw);
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      const hx = b.sx * 0.5 + droneR;
      const hy = b.sy * 0.5 + droneR;
      if (Math.abs(lx) < hx && Math.abs(ly) < hy) {
        const speed = Math.hypot(this.vx, this.vy, this.vz);
        this.lastImpactSpeed = speed;
        this.damagePct = clamp(this.damagePct + Math.max(25, speed * 14), 0, 100);
        if (this.damagePct >= 100 || speed > 5.5) {
          this.crashed = 1;
        }
        // Push out along shallowest horizontal axis
        const penX = hx - Math.abs(lx);
        const penY = hy - Math.abs(ly);
        let pushLx = 0;
        let pushLy = 0;
        if (penX < penY) {
          pushLx = Math.sign(lx || 1) * penX;
        } else {
          pushLy = Math.sign(ly || 1) * penY;
        }
        const cw = Math.cos(b.yaw);
        const sw = Math.sin(b.yaw);
        this.x += pushLx * cw - pushLy * sw;
        this.y += pushLx * sw + pushLy * cw;
        this.vx *= -0.25;
        this.vy *= -0.25;
      }
    }

    for (let i = 0; i < this.trees.length; i++) {
      const tr = this.trees[i];
      const relZ = this.z - tr.z;
      if (relZ < 0 || relZ > tr.trunkHeight + tr.canopyHeight) continue;
      const rAtZ =
        relZ < tr.trunkHeight
          ? tr.trunkRadius
          : tr.canopyRadius * (1 - clamp((relZ - tr.trunkHeight) / tr.canopyHeight, 0, 1));
      const d = Math.hypot(this.x - tr.x, this.y - tr.y);
      if (d < rAtZ + droneR) {
        const speed = Math.hypot(this.vx, this.vy, this.vz);
        this.lastImpactSpeed = speed;
        this.damagePct = clamp(this.damagePct + Math.max(20, speed * 12), 0, 100);
        if (this.damagePct >= 100 || speed > 5.0) {
          this.crashed = 1;
        }
        const inv = d > 0.001 ? 1 / d : 1;
        const push = rAtZ + droneR - d;
        this.x += (this.x - tr.x) * inv * push;
        this.y += (this.y - tr.y) * inv * push;
        this.vx *= -0.2;
        this.vy *= -0.2;
      }
    }
  }

  private computeNearestObstacleDist(): number {
    let best = 9999;
    for (let i = 0; i < this.trees.length; i++) {
      const tr = this.trees[i];
      if (this.z > tr.z + tr.trunkHeight + tr.canopyHeight + 2) continue;
      const d = Math.hypot(this.x - tr.x, this.y - tr.y) - tr.canopyRadius * 0.7;
      if (d < best) best = d;
    }
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i];
      if (this.z > b.z + b.sz + 2) continue;
      const d = Math.hypot(this.x - b.x, this.y - b.y) - Math.max(b.sx, b.sy) * 0.5;
      if (d < best) best = d;
    }
    return Math.max(0, best);
  }

  state(): Float64Array {
    const out = new Float64Array(STATE_LEN);
    out[STATE_IDX.T] = this.t;
    out[STATE_IDX.X] = this.x;
    out[STATE_IDX.Y] = this.y;
    out[STATE_IDX.Z] = this.z;
    out[STATE_IDX.QW] = this.qw;
    out[STATE_IDX.QX] = this.qx;
    out[STATE_IDX.QY] = this.qy;
    out[STATE_IDX.QZ] = this.qz;
    out[STATE_IDX.VX] = this.vx;
    out[STATE_IDX.VY] = this.vy;
    out[STATE_IDX.VZ] = this.vz;
    out[STATE_IDX.WX] = this.wx;
    out[STATE_IDX.WY] = this.wy;
    out[STATE_IDX.WZ] = this.wz;
    out[STATE_IDX.W1] = this.wMotors[0];
    out[STATE_IDX.W2] = this.wMotors[1];
    out[STATE_IDX.W3] = this.wMotors[2];
    out[STATE_IDX.W4] = this.wMotors[3];
    out[STATE_IDX.THRUST_N] = this.thrustN;
    out[STATE_IDX.POWER_W] = this.powerW;
    out[STATE_IDX.BATTERY_WH] = this.batteryWh;
    out[STATE_IDX.BATTERY_PCT] = (this.batteryWh / this.capacityWh) * 100;
    out[STATE_IDX.DAMAGE_PCT] = this.damagePct;
    out[STATE_IDX.CRASHED] = this.crashed;
    out[STATE_IDX.GROUNDED] = this.grounded;
    out[STATE_IDX.LAST_IMPACT_SPEED] = this.lastImpactSpeed;
    out[STATE_IDX.GROUND_Z_BELOW] = this.sampleHeight(this.x, this.y);
    out[STATE_IDX.NEAREST_OBSTACLE_DIST] = this.computeNearestObstacleDist();
    return out;
  }

  obstacles_json(): string {
    return JSON.stringify({
      trees: this.trees,
      boxes: this.boxes,
    });
  }

  terrain_grid_json(n: number): string {
    const res = Math.max(8, Math.min(256, n | 0));
    const heights = new Array<number>(res * res);
    const half = WORLD_SIZE_M * 0.5;
    for (let row = 0; row < res; row++) {
      const y = -half + (row / (res - 1)) * WORLD_SIZE_M;
      for (let col = 0; col < res; col++) {
        const x = -half + (col / (res - 1)) * WORLD_SIZE_M;
        heights[row * res + col] = this.sampleHeight(x, y);
      }
    }
    return JSON.stringify({
      size_m: WORLD_SIZE_M,
      n: res,
      heights,
    });
  }

  recording_json(): string {
    return JSON.stringify({
      engine_version: 'mock-0.1.0',
      seed: this.seed,
      config: this.configJson,
      dt: this.fixedDt,
      inputs: this.inputsLog,
    });
  }
}
