/* tslint:disable */
/* eslint-disable */

export class GameSim {
    free(): void;
    [Symbol.dispose](): void;
    apply_upgrades(json: string): void;
    clear_enemies(): void;
    static default_config(): string;
    drain_events_json(): string;
    dt(): number;
    entities(): Float64Array;
    fire_flare(): boolean;
    fire_gun(x: number, y: number, z: number): void;
    fire_missile(x: number, y: number, z: number): boolean;
    lock_status(): Float64Array;
    constructor(config_json: string, seed: number);
    obstacles_json(): string;
    outside_border(): boolean;
    recording_json(): string;
    static replay(recording_json: string): GameSim;
    reset(seed: number): void;
    set_aim(x: number, y: number, z: number): void;
    set_input(throttle: number, roll: number, pitch: number, yaw: number): void;
    set_mode(mode: number): void;
    set_payload(mass_kg: number): void;
    set_rates(rc_rate: number, super_rate: number, expo: number): void;
    spawn_enemies(json: string): Float64Array;
    state(): Float64Array;
    step(n: number): void;
    terrain_grid_json(n: number): string;
    weapon_status(): Float64Array;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_gamesim_free: (a: number, b: number) => void;
    readonly gamesim_apply_upgrades: (a: number, b: number, c: number) => [number, number];
    readonly gamesim_clear_enemies: (a: number) => void;
    readonly gamesim_default_config: () => [number, number];
    readonly gamesim_drain_events_json: (a: number) => [number, number];
    readonly gamesim_dt: (a: number) => number;
    readonly gamesim_entities: (a: number) => [number, number];
    readonly gamesim_fire_flare: (a: number) => number;
    readonly gamesim_fire_gun: (a: number, b: number, c: number, d: number) => void;
    readonly gamesim_fire_missile: (a: number, b: number, c: number, d: number) => number;
    readonly gamesim_lock_status: (a: number) => [number, number];
    readonly gamesim_new: (a: number, b: number, c: number) => [number, number, number];
    readonly gamesim_obstacles_json: (a: number) => [number, number];
    readonly gamesim_outside_border: (a: number) => number;
    readonly gamesim_recording_json: (a: number) => [number, number];
    readonly gamesim_replay: (a: number, b: number) => [number, number, number];
    readonly gamesim_reset: (a: number, b: number) => [number, number];
    readonly gamesim_set_aim: (a: number, b: number, c: number, d: number) => void;
    readonly gamesim_set_input: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly gamesim_set_mode: (a: number, b: number) => [number, number];
    readonly gamesim_set_payload: (a: number, b: number) => void;
    readonly gamesim_set_rates: (a: number, b: number, c: number, d: number) => void;
    readonly gamesim_spawn_enemies: (a: number, b: number, c: number) => [number, number, number, number];
    readonly gamesim_state: (a: number) => [number, number];
    readonly gamesim_step: (a: number, b: number) => void;
    readonly gamesim_terrain_grid_json: (a: number, b: number) => [number, number];
    readonly gamesim_weapon_status: (a: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
