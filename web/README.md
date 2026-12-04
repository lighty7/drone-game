# FPV Drone Delivery Sim (Web Client - Phase 1)

Vite + TypeScript + Three.js client with a React HUD/settings overlay and Web Worker physics simulation.

## Build & Run

```bash
npm install
npm run dev
```

For a production typecheck and bundle:

```bash
npm run build
```

When `../crates/game-wasm/pkg` is built (`wasm-pack build --target web`), `src/worker/sim.worker.ts` automatically loads the Rust `GameSim` WASM module. When the package is absent, the worker falls back to the built-in deterministic `MockGameSim` so the game is immediately playable.

## Controls

### Keyboard
- `W / S` or `Up / Down`: Pitch forward / back
- `A / D`: Roll left / right
- `Q / E` or `Left / Right`: Yaw left / right
- `Space / Shift`: Throttle up / down (spring-centered at `0.5` hover with expo)
- `1 / 2 / 3`: Flight mode (`Angle` / `GPS-Assist` / `Acro`)
- `C`: Cycle camera (`FPV` / `Chase` / `Map`)
- `R`: Reset drone to launch pad
- `Tab / Esc`: Toggle Settings & Key Help panel

### Gamepad (Mode 2)
- Left stick: Throttle (vertical, 0.5 hover center configurable) & Yaw (horizontal)
- Right stick: Pitch (vertical) & Roll (horizontal)
- 5% deadzone and stick expo applied automatically.

## Architecture
- `src/worker/sim.worker.ts`: Fixed-step accumulator loop with capped catch-up steps and transferable `Float64Array` snapshots.
- `src/worker/mockSim.ts`: Point-mass quadrotor fallback physics, procedural terrain, and obstacle layout matching `CONTRACT.md`.
- `src/input/inputManager.ts`: Exponential-ramp keyboard smoothing (`0.15s` attack / `0.08s` release) and Gamepad API Mode 2 sampling.
- `src/render/`: Three.js terrain mesh, instanced trees/boxes, quadrotor model, FPV/Chase/Map cameras, and snapshot interpolation.
- `src/hud/` & `src/ui/`: Attitude horizon, compass strip, telemetry, battery/damage/throttle bars, north-up fog-of-war minimap with fuzzy target zone hook, and `localStorage`-persisted settings.
