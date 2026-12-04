# FPV Drone Delivery Sim (Web Client)

Vite + TypeScript + Three.js FPV drone delivery simulator with a React HUD/contract UI and Web Worker physics simulation.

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
- `C`: Cycle camera (`FPV` / `Chase` / `Map` — Map view shows the fuzzy search circle only)
- `R`: Restart current contract / reset drone to launch pad
- `Tab / Esc`: Toggle Settings & Key Help panel

### Gamepad (Mode 2)
- Left stick: Throttle (vertical, 0.5 hover center configurable) & Yaw (horizontal)
- Right stick: Pitch (vertical) & Roll (horizontal)
- 5% deadzone and stick expo applied automatically.

### HUD Controls
- `MAP N-UP / MAP ROT` (minimap header): Toggle North-Up vs Rotating heading-up minimap
- `PING: ON / OFF` (top bar): Mute/unmute WebAudio proximity ping
- `CONTRACTS` (top bar): Return to the 3-contract dispatch board

## Game Loop & World

1. **Seeded World Generation (`src/game/world.ts`)**: Extends `GameSim.default_config()` deterministically from the world seed with rolling terrain, dense forest patches, a small town (10-20 buildings on a `flat` terrain feature), a lake basin (`pit` terrain feature with a rendered water plane), cylindrical rock obstacles, and flat landing pads. A loading overlay is shown while the world and simulation are initialized.
2. **Contract Dispatch (`src/game/contracts.ts`)**: Generates 3 contracts per batch from the sector seed, pairing flat pickup and delivery pads spaced 300-700 m apart with payload mass (`0.3-2.0 kg`), fragility limits (max impact speed and hull damage), deadline, and payout.
3. **Delivery Flow**:
   - **Contract Board -> Briefing -> Fly to Pickup**: Navigate using the fuzzy search circle (radius 80-150 m), compass bearing tick, distance band, and landmark hint. Within 60 m of the pad, a translucent landing beacon appears and proximity ping cadence accelerates. Land within 4 m of the pad center at `< 1.5 m/s` for `1.5 s` to load the payload (`set_payload`).
   - **Fly to Delivery -> Delivered / Failed**: Haul the loaded payload to the delivery pad and hold for `1.5 s` to release. Crashes, depleted battery, missed deadlines, water landings, or exceeding fragility impact/damage limits end the run as Failed.
   - **Result & Scoring**: Reports flight time, energy used (Wh), hull damage, smoothness (input change RMS), landing accuracy (m), and navigation hint tier multiplier (`Off: 1.5x`, `Circle: 1.0x`, `Circle + Exact Line: 0.8x`), with JSON result export.

## Architecture
- `src/game/world.ts`: Deterministic seeded world config generator (`world.obstacles`, `world.forest`, `world.terrain.features`).
- `src/game/contracts.ts`: Contract generator, delivery state machine, metrics tracker, and scoring.
- `src/game/audio.ts`: WebAudio proximity ping synthesizer.
- `src/worker/sim.worker.ts` & `src/worker/mockSim.ts`: Fixed-step accumulator worker with WASM `GameSim` + `MockGameSim` fallback.
- `src/render/`: Three.js terrain, water plane, instanced trees/buildings/rocks, 60 m landing beacon, and FPV/Chase/Map cameras.
- `src/hud/` & `src/ui/`: Attitude horizon, compass strip with target tick, north-up/rotating fog-of-war minimap, contract board, briefing, result screen, and persisted settings.
