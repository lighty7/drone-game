# Drone Delivery Game

An FPV quadcopter delivery game that runs in the browser. Fly in first person, dodge trees and obstacles, manage your battery, and deliver packages. The flight physics come from [drone-sim](https://github.com/lighty7/drone-sim) (Rust compiled to WebAssembly), so thrust, drag, wind, battery sag and collisions are modelled, not faked.

**Status: early playable build.** Flight, cameras, HUD and obstacles work. Contracts, upgrades, ghost replay and realistic graphics are in progress.

## Play

```bash
git clone https://github.com/lighty7/drone-game.git
cd drone-game/web
npm install
npm run dev        # open the printed localhost URL
```

No Rust needed: the prebuilt wasm engine is committed in `crates/game-wasm/pkg`.

## Controls

| Key | Action |
|---|---|
| Space / Shift | Throttle up / down |
| W / S | Pitch forward / back |
| A / D | Roll left / right |
| Q / E | Yaw left / right |
| 1 / 2 / 3 | Flight mode: Angle (self-levelling), GPS-assist (holds position), Acro (rate) |
| C | Cycle camera: FPV, chase, map |

Gamepads (Mode 2) are supported. Settings cover camera uptilt, field of view and rates.

## Layout

```
crates/game-core    Rust: stateful fixed-step sim, flight modes, damage, deterministic replay
crates/game-wasm    wasm-bindgen wrapper (prebuilt pkg committed)
web/                Vite + TypeScript + three.js client (physics in a Web Worker)
CONTRACT.md         engine <-> web interface
GRAPHICS.md         plan for realistic graphics
```

Physics is deterministic: a run is its seed, config and recorded inputs, which is what replays and ghosts are built on.

## Build from source

Needs Rust stable, `wasm-pack` and Node.js 18+.

```bash
cargo test
wasm-pack build crates/game-wasm --target web --release
cd web && npm install && npm run build
```

## Roadmap

World with forest and town, contracts with a fuzzy search circle and compass instead of exact pointers, drone upgrades, route recording and ghost replay, realistic graphics.

## License

MIT, see [LICENSE](LICENSE).
