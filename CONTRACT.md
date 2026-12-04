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

## Deviations / clarifications (engine, game-core + game-wasm)
- Physics dep: `sim-core` git rev `68a6a2f2b1e5` (all needed items were public; nothing copied). `serde_json` uses `float_roundtrip` so recordings replay bit-exactly.
- Stick conventions: `roll>0` roll right (moves -y body-left), `pitch>0` nose down / forward, `yaw>0` clockwise (turn right). Body frame x fwd, y left, z up. Quaternion order in `state` is [qw,qx,qy,qz].
- `seed` seeds wind gusts (`sim.seed`); terrain/forest seeds come from the config. `GameSim.new` seed is a JS number cast to u64. `set_mode`, `apply_upgrades`, `reset`, `new`, `replay` throw (JsError) on bad input.
- Angle: tilt cap 40 deg, yaw stick = rate (160 deg/s max). Mid-stick (0.5) = hover for the *current total mass* (payload included); throttle=1 gives 95% of max thrust. GPS-assist: sticks = velocity (<=10 m/s, tilt cap 35 deg), throttle stick = climb rate (+-), centered sticks latch position/altitude hold once speed <0.5 m/s (<0.4 m/s vertical). Acro: thrust = Tmax*throttle^2; rate = 200*rc_rate*xe/(1-|xe|*super_rate) deg/s with xe = c*x+(1-c)*|x|^3*x, c = 1-expo. Defaults rc 1.0, super 0.6, expo 0.3.
- `apply_upgrades` accepts k_t, k_q, omega_max, motor_tau, mass, capacity_wh, r_int, inertia_diag, cd_a_body only; unknown keys or non-positive values are rejected without applying anything. `r_int` only matters with battery model `r_int`.
- Damage: ground/roof impact speed v (vertical): damage += (v-2.5)*12, crash at v>=8; obstacle side hit: damage += (|v|-0.5)*15, crash at |v|>=3; damage>=100 also sets crashed. Crashed or empty battery = motors cut until `reset`. Side hits undo horizontal motion (drone slides down); gentle descents onto an obstacle top rest on it (grounded=1). `last_impact_speed` only updates for impacts >1 m/s. `ground_z_below` is terrain height; `nearest_obstacle_dist` is 3D distance to the nearest obstacle volume (1e6 if none).
- `terrain_grid_json(n)`: `heights[j*n+i]` at x=-size/2+i*size/(n-1), y=-size/2+j*size/(n-1). `obstacles_json()` = array of sim-core obstacles plus `base_z`.
- `reset(seed)` restores the original config (payload/upgrades/rates cleared) and clears the recording.
- Recording adds `seed` and `events:[{step,kind:"rates"|"payload"|"upgrades",value}]` (non-input changes must be replayed too); `config` is the base config. Inputs rows are `[step,throttle,roll,pitch,yaw,mode]`, applied before physics step `step`. `GameSim.replay` returns a sim that injects the recorded changes itself as you call `step(n)` (any chunking gives identical states). Extra: `dt()` exposed.

## Combat (crates/game-core/src/combat.rs) and border
All combat state is deterministic (own splitmix64 RNG seeded from `seed`); spawns/fire/aim are recorded as events (`spawn`,`clear`,`aim`,`gun`,`missile`,`flare`) and replayed. `STATE_LEN` stays 28.
- `spawn_enemies(json) -> Float64Array(ids)`: `[{type:"hunter"|"courier",x,y,z,difficulty 0..2}]` (z absolute, lifted above terrain/obstacles). `clear_enemies()`.
- `set_aim(x,y,z)` (camera axis incl. uptilt; seeker uses it; recorded only if it changed >~0.6 deg), `fire_gun(x,y,z)` (rate-limited 20/s, heat), `fire_missile(x,y,z) -> bool` (uses lock if locked, else seeks in flight; 8 missiles, 1.5 s cd), `fire_flare() -> bool` (12 flares, diverts enemy missiles >25 m away, 80%).
- `lock_status() -> [state 0 none|1 acquiring|2 locked, target_id, progress 0..1]` (15 deg cone, 700 m, LOS, 1.5 s continuous). `weapon_status() -> [heat 0..1, overheated, missiles_left, flares_left, missile_cooldown_s]`.
- `outside_border() -> bool`: |x| or |y| > 0.46*size_m. Soft spring/damping pushes back; hard clamp at 0.5*size_m.
- `entities() -> Float64Array`, stride 12 per entity: `[kind, id, x,y,z, vx,vy,vz, a,b,c,d]`.
  - kind 0 enemy: a=hp, b=state (0 patrol,1 detect,2 attack/flee,3 search,4 evade), c=type (0 hunter,1 courier), d=flags bitmask (1 charging/telegraph, 2 holds attack token, 4 is player's lock target).
  - kind 1 bullet: a=owner (0 player,1 enemy), b=life left s.
  - kind 2 missile: a=owner, b=target kind (0 none,1 enemy,2 player,3 flare), c=age s, d=1 while motor burning.
  - kind 3 flare: a=life left s.
- `drain_events_json() -> string` JSON array (clears queue), each with `t` and `step`: `hit {id,dmg,hp,src:"gun"|"missile",x,y,z}`, `kill {id,type,by,x,y,z}`, `lock_acquired {id}`, `lock_lost {id}`, `missile_warning {id (missile id, 0 while charging),enemy,launched?}`, `player_hit {dmg,src}`, `impact {x,y,z,k:0 world|1 enemy|2 player}`, `explosion {x,y,z,owner}`, `enemy_charge {id}`, `enemy_fire {id}`. Not part of recordings.
- Enemy gun/missile damage goes into the normal `damage_pct`; crashed at >=100.
