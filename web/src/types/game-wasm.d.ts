declare module '../../../crates/game-wasm/pkg' {
  export default function init(module_or_path?: RequestInfo | URL | Response | BufferSource | WebAssembly.Module): Promise<unknown>;

  export class GameSim {
    constructor(config_json: string, seed: number);
    static default_config(): string;
    static replay(recording_json: string): unknown;
    dt(): number;
    set_input(throttle: number, roll: number, pitch: number, yaw: number): void;
    set_mode(mode: number): void;
    set_rates(rc_rate: number, super_rate: number, expo: number): void;
    set_payload(mass_kg: number): void;
    apply_upgrades(json: string): void;
    step(n: number): void;
    state(): Float64Array;
    obstacles_json(): string;
    terrain_grid_json(n: number): string;
    reset(seed: number): void;
    recording_json(): string;
    spawn_enemies(json: string): Float64Array;
    clear_enemies(): void;
    set_aim(x: number, y: number, z: number): void;
    fire_gun(x: number, y: number, z: number): void;
    fire_missile(x: number, y: number, z: number): boolean;
    fire_flare(): boolean;
    entities(): Float64Array;
    drain_events_json(): string;
    lock_status(): Float64Array;
    weapon_status(): Float64Array;
    outside_border(): boolean;
    free?(): void;
  }
}
