import { STATE_LEN, type SimBackend, type WorkerInMessage, type WorkerOutMessage } from '../sim/protocol';
import { MockGameSim } from './mockSim';

interface SimLike {
  dt(): number;
  set_input(throttle: number, roll: number, pitch: number, yaw: number): void;
  set_mode(mode: number): void;
  set_rates(rcRate: number, superRate: number, expo: number): void;
  set_payload(massKg: number): void;
  apply_upgrades(json: string): void;
  step(n: number): void;
  state(): Float64Array;
  obstacles_json(): string;
  terrain_grid_json(n: number): string;
  reset(seed: number): void;
  // Combat API (wasm backend only; absent on the mock sim).
  spawn_enemies?(json: string): Float64Array;
  clear_enemies?(): void;
  set_aim?(x: number, y: number, z: number): void;
  fire_gun?(x: number, y: number, z: number): void;
  fire_missile?(x: number, y: number, z: number): boolean;
  fire_flare?(): boolean;
  entities?(): Float64Array;
  drain_events_json?(): string;
  lock_status?(): Float64Array;
  weapon_status?(): Float64Array;
  outside_border?(): boolean;
}

interface WorkerScopeLike {
  onmessage: ((ev: MessageEvent<WorkerInMessage>) => void) | null;
  postMessage(message: WorkerOutMessage, transfer?: Transferable[]): void;
}

const workerSelf = globalThis as unknown as WorkerScopeLike;

const TICK_MS = 8; // ~125 Hz snapshot cadence
const MAX_FRAME_DT = 0.05;
const MAX_STEPS_PER_TICK = 25;

let sim: SimLike | null = null;
let backend: SimBackend = 'mock';
let terrainResolution = 96;
let paused = false;
let accumulator = 0;
let lastPerfMs = 0;
let loopTimer: ReturnType<typeof setInterval> | null = null;
let combatEnabled = false;

async function getDefaultConfig(): Promise<{ configJson: string; backend: SimBackend }> {
  try {
    const pkg = await import('../../../crates/game-wasm/pkg');
    await pkg.default();
    return { configJson: pkg.GameSim.default_config(), backend: 'wasm' };
  } catch (err) {
    console.warn('[sim.worker] wasm unavailable, using mock default_config:', err);
    return { configJson: MockGameSim.default_config(), backend: 'mock' };
  }
}

async function createSim(configJson: string, seed: number): Promise<{ instance: SimLike; backend: SimBackend }> {
  try {
    const pkg = await import('../../../crates/game-wasm/pkg');
    await pkg.default();
    const cfg = configJson || pkg.GameSim.default_config();
    const instance = new pkg.GameSim(cfg, seed);
    return { instance, backend: 'wasm' };
  } catch (err) {
    console.warn('[sim.worker] wasm unavailable or rejected config, using mock:', err);
    const cfg = configJson || MockGameSim.default_config();
    const instance = new MockGameSim(cfg, seed);
    return { instance, backend: 'mock' };
  }
}

function postStateSnapshot(): void {
  if (!sim) return;
  const raw = sim.state();
  // Copy into a dedicated transferable Float64Array so wasm linear memory is never detached.
  const transfer = new Float64Array(STATE_LEN);
  transfer.set(raw.subarray(0, STATE_LEN));
  workerSelf.postMessage({ type: 'state', state: transfer, backend }, [transfer.buffer]);
  postCombatSnapshot();
}

function postCombatSnapshot(): void {
  if (!sim || !combatEnabled || backend !== 'wasm' || !sim.entities) return;
  const raw = sim.entities();
  const entities = new Float64Array(raw.length);
  entities.set(raw);
  const lock = sim.lock_status ? Array.from(sim.lock_status()) : [0, 0, 0];
  const weapon = sim.weapon_status ? Array.from(sim.weapon_status()) : [0, 0, 0, 0, 0];
  workerSelf.postMessage(
    {
      type: 'combat',
      entities,
      events: sim.drain_events_json ? sim.drain_events_json() : '[]',
      lock,
      weapon,
      outside: sim.outside_border ? sim.outside_border() : false,
    },
    [entities.buffer],
  );
}

function startLoop(): void {
  if (loopTimer !== null) return;
  lastPerfMs = performance.now();
  loopTimer = setInterval(() => {
    if (!sim || paused) {
      lastPerfMs = performance.now();
      return;
    }

    const now = performance.now();
    const frameDt = Math.min(MAX_FRAME_DT, Math.max(0, (now - lastPerfMs) / 1000));
    lastPerfMs = now;
    accumulator += frameDt;

    const dt = sim.dt();
    let steps = Math.floor(accumulator / dt);
    if (steps > MAX_STEPS_PER_TICK) {
      steps = MAX_STEPS_PER_TICK;
      accumulator = 0;
    } else {
      accumulator -= steps * dt;
    }

    if (steps > 0) {
      sim.step(steps);
      postStateSnapshot();
    }
  }, TICK_MS);
}

workerSelf.onmessage = async (ev: MessageEvent<WorkerInMessage>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'get_default_config': {
        const res = await getDefaultConfig();
        workerSelf.postMessage({
          type: 'default_config',
          configJson: res.configJson,
          backend: res.backend,
        });
        break;
      }
      case 'init': {
        terrainResolution = msg.terrainRes ?? 96;
        const seed = msg.seed ?? 1337;
        const created = await createSim(msg.configJson ?? '', seed);
        sim = created.instance;
        backend = created.backend;
        accumulator = 0;
        workerSelf.postMessage({
          type: 'ready',
          backend,
          dt: sim.dt(),
          terrainJson: sim.terrain_grid_json(terrainResolution),
          obstaclesJson: sim.obstacles_json(),
          seed,
        });
        postStateSnapshot();
        startLoop();
        break;
      }
      case 'input':
        sim?.set_input(msg.throttle, msg.roll, msg.pitch, msg.yaw);
        break;
      case 'mode':
        sim?.set_mode(msg.mode);
        break;
      case 'rates':
        sim?.set_rates(msg.rcRate, msg.superRate, msg.expo);
        break;
      case 'reset': {
        if (!sim) break;
        const seed = msg.seed ?? 1337;
        sim.reset(seed);
        accumulator = 0;
        combatEnabled = false;
        workerSelf.postMessage({
          type: 'world',
          terrainJson: sim.terrain_grid_json(terrainResolution),
          obstaclesJson: sim.obstacles_json(),
          seed,
        });
        postStateSnapshot();
        break;
      }
      case 'pause':
        paused = msg.paused;
        lastPerfMs = performance.now();
        break;
      case 'set_payload':
        sim?.set_payload(msg.massKg);
        break;
      case 'apply_upgrades':
        sim?.apply_upgrades(msg.json);
        break;
      case 'spawn_enemies':
        if (sim?.spawn_enemies && backend === 'wasm') {
          combatEnabled = true;
          sim.spawn_enemies(msg.json);
        }
        break;
      case 'clear_enemies':
        sim?.clear_enemies?.();
        combatEnabled = false;
        break;
      case 'aim':
        if (backend === 'wasm') sim?.set_aim?.(msg.x, msg.y, msg.z);
        break;
      case 'fire_gun':
        if (backend === 'wasm') sim?.fire_gun?.(msg.x, msg.y, msg.z);
        break;
      case 'fire_missile':
        if (backend === 'wasm') sim?.fire_missile?.(msg.x, msg.y, msg.z);
        break;
      case 'fire_flare':
        if (backend === 'wasm') sim?.fire_flare?.();
        break;
    }
  } catch (err) {
    workerSelf.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
