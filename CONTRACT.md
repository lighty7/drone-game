# game-core / game-wasm <-> web contract (v0 sketch; the engine author may append deviations at the bottom)
Physics reuses `sim-core` from github.com/lighty7/drone-sim (git dependency, pinned rev). Units SI. Z up, world origin at centre, 1000x1000 m default.

wasm class `GameSim` (wasm-bindgen, `--target web`, prebuilt pkg committed at crates/game-wasm/pkg):
- `GameSim.new(config_json: string, seed: number)`; `config_json` is a sim-core config JSON (obstacles, forest and terrain features allowed) or "" for defaults. `static default_config(): string`.
- `set_input(throttle, roll, pitch, yaw)`: throttle in [0,1], others in [-1,1]. `set_mode(0 angle | 1 gps_assist | 2 acro)`. `set_rates(rc_rate, super_rate, expo)`. `set_payload(mass_kg)`. `apply_upgrades(json)`: overrides of drone params (k_t, motor_tau, mass, capacity_wh, r_int, inertia_diag, cd_a_body).
- `step(n)`: advance n fixed physics steps of `dt()` (default 0.002 s) using the latest input.
- `state(): Float64Array` = [t, x,y,z, qw,qx,qy,qz, vx,vy,vz, wx,wy,wz (body rates), w1,w2,w3,w4, thrust_n, power_w, battery_wh, battery_pct, damage_pct, crashed(0/1), grounded(0/1), last_impact_speed, ground_z_below, nearest_obstacle_dist].
- `obstacles_json(): string`, `terrain_grid_json(n): string` (`{size_m,n,heights}` row-major), `reset(seed)`.
- `recording_json(): string` -> `{engine_version, seed, config, dt, inputs:[[step_index,throttle,roll,pitch,yaw,mode],...]}` (inputs recorded on change). `GameSim.replay(recording_json)` reproduces identical states (deterministic).

Web side: physics runs in a Web Worker with a fixed-step accumulator; the main thread renders interpolated snapshots with three.js.
