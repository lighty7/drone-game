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
    free?(): void;
  }
}
