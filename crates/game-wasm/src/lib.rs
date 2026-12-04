//! wasm-bindgen wrapper exposing `GameSim` per CONTRACT.md.

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct GameSim {
    inner: game_core::GameSim,
}

fn err(e: String) -> JsError {
    JsError::new(&e)
}

#[wasm_bindgen]
impl GameSim {
    #[wasm_bindgen(constructor)]
    pub fn new(config_json: &str, seed: f64) -> Result<GameSim, JsError> {
        Ok(GameSim { inner: game_core::GameSim::new(config_json, seed as u64).map_err(err)? })
    }

    pub fn default_config() -> String {
        game_core::GameSim::default_config()
    }

    pub fn replay(recording_json: &str) -> Result<GameSim, JsError> {
        Ok(GameSim { inner: game_core::GameSim::replay(recording_json).map_err(err)? })
    }

    pub fn dt(&self) -> f64 {
        self.inner.dt()
    }

    pub fn set_input(&mut self, throttle: f64, roll: f64, pitch: f64, yaw: f64) {
        self.inner.set_input(throttle, roll, pitch, yaw);
    }

    pub fn set_mode(&mut self, mode: i32) -> Result<(), JsError> {
        self.inner.set_mode(mode).map_err(err)
    }

    pub fn set_rates(&mut self, rc_rate: f64, super_rate: f64, expo: f64) {
        self.inner.set_rates(rc_rate, super_rate, expo);
    }

    pub fn set_payload(&mut self, mass_kg: f64) {
        self.inner.set_payload(mass_kg);
    }

    pub fn apply_upgrades(&mut self, json: &str) -> Result<(), JsError> {
        self.inner.apply_upgrades(json).map_err(err)
    }

    pub fn step(&mut self, n: u32) {
        self.inner.step(n);
    }

    pub fn state(&self) -> Vec<f64> {
        self.inner.state()
    }

    pub fn obstacles_json(&self) -> String {
        self.inner.obstacles_json()
    }

    pub fn terrain_grid_json(&self, n: u32) -> String {
        self.inner.terrain_grid_json(n as usize)
    }

    pub fn reset(&mut self, seed: f64) -> Result<(), JsError> {
        self.inner.reset(seed as u64).map_err(err)
    }

    pub fn recording_json(&self) -> String {
        self.inner.recording_json()
    }

    pub fn spawn_enemies(&mut self, json: &str) -> Result<Vec<f64>, JsError> {
        self.inner.spawn_enemies(json).map_err(err)
    }

    pub fn clear_enemies(&mut self) {
        self.inner.clear_enemies();
    }

    pub fn set_aim(&mut self, x: f64, y: f64, z: f64) {
        self.inner.set_aim(x, y, z);
    }

    pub fn fire_gun(&mut self, x: f64, y: f64, z: f64) {
        self.inner.fire_gun(x, y, z);
    }

    pub fn fire_missile(&mut self, x: f64, y: f64, z: f64) -> bool {
        self.inner.fire_missile(x, y, z)
    }

    pub fn fire_flare(&mut self) -> bool {
        self.inner.fire_flare()
    }

    pub fn entities(&self) -> Vec<f64> {
        self.inner.entities()
    }

    pub fn drain_events_json(&mut self) -> String {
        self.inner.drain_events_json()
    }

    pub fn lock_status(&self) -> Vec<f64> {
        self.inner.lock_status()
    }

    pub fn weapon_status(&self) -> Vec<f64> {
        self.inner.weapon_status()
    }

    pub fn outside_border(&self) -> bool {
        self.inner.outside_border()
    }
}
