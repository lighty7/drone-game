//! Stateful, deterministic drone game simulation built on `sim-core` physics.

pub mod combat;
pub mod control;
#[cfg(test)]
mod tests;

use std::collections::VecDeque;

use glam::DVec3;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sim_core::config::SimConfig;
use sim_core::env::{density_at, gravity_at, WindState};
use sim_core::expr::CompiledExpressions;
use sim_core::obstacles::{footprint_dist, ObstacleSet};
use sim_core::physics::{evaluate_outputs, step_physics, SimState, StepOutputs};
use sim_core::terrain::Terrain;

pub use control::{rate_curve, Input, Mode, Rates};
use control::{Controller, Ctx};

pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
/// Number of values in [`GameSim::state`].
pub const STATE_LEN: usize = 28;

const DRONE_RADIUS_M: f64 = 0.3;
const GROUND_SAFE_SPEED: f64 = 2.5;
const GROUND_DAMAGE_PER_MPS: f64 = 12.0;
const GROUND_CRASH_SPEED: f64 = 8.0;
const OBSTACLE_SAFE_SPEED: f64 = 0.5;
const OBSTACLE_DAMAGE_PER_MPS: f64 = 15.0;
const OBSTACLE_CRASH_SPEED: f64 = 3.0;
const MIN_REPORTED_IMPACT: f64 = 1.0;
const GROUNDED_AGL: f64 = 0.06;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RecEvent {
    step: u64,
    kind: String,
    value: Value,
}

/// A recorded input row: `[step, throttle, roll, pitch, yaw, mode]`.
type InputRow = [f64; 6];

pub struct GameSim {
    base_cfg: SimConfig,
    cfg: SimConfig,
    seed: u64,
    terrain: Terrain,
    obstacles: ObstacleSet,
    exprs: CompiledExpressions,
    wind: WindState,
    state: SimState,
    out: StepOutputs,
    ctrl: Controller,
    input: Input,
    mode: Mode,
    rates: Rates,
    step_count: u64,
    damage: f64,
    crashed: bool,
    grounded: bool,
    last_impact: f64,
    inputs: Vec<InputRow>,
    events: Vec<RecEvent>,
    pending_inputs: VecDeque<InputRow>,
    pending_events: VecDeque<RecEvent>,
    combat: combat::Combat,
}

fn vec3(v: &Value) -> DVec3 {
    let a: Vec<f64> = serde_json::from_value(v.clone()).unwrap_or_default();
    if a.len() == 3 {
        DVec3::new(a[0], a[1], a[2])
    } else {
        DVec3::X
    }
}

impl GameSim {
    /// `config_json` is a sim-core config JSON, or empty for defaults.
    pub fn new(config_json: &str, seed: u64) -> Result<GameSim, String> {
        let cfg: SimConfig = if config_json.trim().is_empty() {
            SimConfig::default()
        } else {
            serde_json::from_str(config_json).map_err(|e| format!("invalid config json: {e}"))?
        };
        Self::build(cfg, seed)
    }

    pub fn default_config() -> String {
        serde_json::to_string(&SimConfig::default()).unwrap_or_default()
    }

    fn build(mut cfg: SimConfig, seed: u64) -> Result<GameSim, String> {
        if cfg.sim.dt.is_nan() || cfg.sim.dt <= 0.0 || !cfg.sim.dt.is_finite() {
            return Err("sim.dt must be positive and finite".into());
        }
        if cfg.drone.mass.is_nan() || cfg.drone.mass <= 0.0 {
            return Err("drone.mass must be positive".into());
        }
        cfg.sim.seed = seed;
        cfg.validate()?;
        let base_cfg = cfg.clone();
        let mut exprs = CompiledExpressions::compile(&cfg.expressions)?;
        let terrain = Terrain::from_config(&cfg.world);
        let obstacles = ObstacleSet::new(&cfg.world, &terrain);
        let mut wind = WindState::new(&cfg.environment.wind, seed);
        let (sx, sy) = (cfg.mission.start_xy[0], cfg.mission.start_xy[1]);
        let gz = terrain.height_at(sx, sy);
        let state = SimState::at_ground(sx, sy, gz, cfg.drone.rotor.omega_min);
        let w0 = wind.sample(&cfg.environment.wind, state.pos.z, gz, 0.0, 0.0);
        let out = evaluate_outputs(&state, w0, gz, &cfg, &mut exprs);
        Ok(GameSim {
            base_cfg,
            cfg,
            seed,
            terrain,
            obstacles,
            exprs,
            wind,
            state,
            out,
            ctrl: Controller::new(),
            input: Input::default(),
            mode: Mode::Angle,
            rates: Rates::default(),
            step_count: 0,
            damage: 0.0,
            crashed: false,
            grounded: true,
            last_impact: 0.0,
            inputs: Vec::new(),
            events: Vec::new(),
            pending_inputs: VecDeque::new(),
            pending_events: VecDeque::new(),
            combat: combat::Combat::new(seed),
        })
    }

    pub fn dt(&self) -> f64 {
        self.cfg.sim.dt
    }

    pub fn step_count(&self) -> u64 {
        self.step_count
    }

    /// Restarts from the original config (upgrades/payload/rates are cleared) with a new seed.
    pub fn reset(&mut self, seed: u64) -> Result<(), String> {
        let cfg = self.base_cfg.clone();
        *self = Self::build(cfg, seed)?;
        Ok(())
    }

    pub fn set_input(&mut self, throttle: f64, roll: f64, pitch: f64, yaw: f64) {
        let new = Input { throttle, roll, pitch, yaw }.sanitized();
        if new != self.input {
            self.input = new;
            self.record_input();
        }
    }

    pub fn set_mode(&mut self, mode: i32) -> Result<(), String> {
        let m = Mode::from_index(mode as i64).ok_or_else(|| format!("unknown mode {mode}"))?;
        if m != self.mode {
            self.mode = m;
            self.ctrl.reset();
            self.record_input();
        }
        Ok(())
    }

    pub fn mode(&self) -> Mode {
        self.mode
    }

    pub fn set_rates(&mut self, rc_rate: f64, super_rate: f64, expo: f64) {
        let r = Rates {
            rc_rate: if rc_rate.is_finite() { rc_rate.clamp(0.0, 5.0) } else { 1.0 },
            super_rate: if super_rate.is_finite() { super_rate.clamp(0.0, 0.95) } else { 0.0 },
            expo: if expo.is_finite() { expo.clamp(0.0, 1.0) } else { 0.0 },
        };
        self.rates = r;
        self.push_event("rates", json!([r.rc_rate, r.super_rate, r.expo]));
    }

    pub fn set_payload(&mut self, mass_kg: f64) {
        let m = if mass_kg.is_finite() { mass_kg.max(0.0) } else { 0.0 };
        self.cfg.drone.payload.payload_mass = m;
        self.push_event("payload", json!(m));
    }

    /// Overrides drone parameters: k_t, k_q, omega_max, motor_tau, mass, capacity_wh, r_int,
    /// inertia_diag, cd_a_body. Unknown keys or invalid values are rejected (nothing applied).
    pub fn apply_upgrades(&mut self, json_str: &str) -> Result<(), String> {
        let v: Value = serde_json::from_str(json_str).map_err(|e| format!("invalid upgrades json: {e}"))?;
        let obj = v.as_object().ok_or("upgrades must be a JSON object")?;
        let mut cfg = self.cfg.clone();
        for (k, val) in obj {
            let num = |val: &Value| -> Result<f64, String> {
                val.as_f64()
                    .filter(|x| x.is_finite() && *x > 0.0)
                    .ok_or_else(|| format!("upgrade '{k}' must be a positive number"))
            };
            let arr3 = |val: &Value| -> Result<[f64; 3], String> {
                let a = val.as_array().filter(|a| a.len() == 3).ok_or_else(|| format!("upgrade '{k}' must be [x,y,z]"))?;
                let mut o = [0.0; 3];
                for (i, e) in a.iter().enumerate() {
                    o[i] = e
                        .as_f64()
                        .filter(|x| x.is_finite() && *x >= 0.0)
                        .ok_or_else(|| format!("upgrade '{k}' must hold non-negative numbers"))?;
                }
                Ok(o)
            };
            match k.as_str() {
                "k_t" => cfg.drone.rotor.k_t = num(val)?,
                "k_q" => cfg.drone.rotor.k_q = num(val)?,
                "omega_max" => cfg.drone.rotor.omega_max = num(val)?,
                "motor_tau" => cfg.drone.motor.motor_tau = num(val)?,
                "mass" => cfg.drone.mass = num(val)?,
                "capacity_wh" => cfg.drone.battery.capacity_wh = num(val)?,
                "r_int" => cfg.drone.battery.r_int = num(val)?,
                "inertia_diag" => {
                    let a = arr3(val)?;
                    if a.iter().any(|x| *x <= 0.0) {
                        return Err("upgrade 'inertia_diag' must be positive".into());
                    }
                    cfg.drone.inertia_diag = a;
                }
                "cd_a_body" => cfg.drone.cd_a_body = arr3(val)?,
                other => return Err(format!("unknown upgrade key '{other}'")),
            }
        }
        self.cfg = cfg;
        self.push_event("upgrades", v);
        Ok(())
    }

    fn push_event(&mut self, kind: &str, value: Value) {
        self.events.push(RecEvent { step: self.step_count, kind: kind.into(), value });
    }

    fn record_input(&mut self) {
        let row = [
            self.step_count as f64,
            self.input.throttle,
            self.input.roll,
            self.input.pitch,
            self.input.yaw,
            self.mode as i32 as f64,
        ];
        match self.inputs.last_mut() {
            Some(last) if last[0] == row[0] => *last = row,
            _ => self.inputs.push(row),
        }
    }

    /// Advances `n` fixed physics steps.
    pub fn step(&mut self, n: u32) {
        for _ in 0..n {
            self.step_once();
        }
    }

    fn apply_pending(&mut self) {
        while self.pending_events.front().is_some_and(|e| e.step <= self.step_count) {
            let e = self.pending_events.pop_front().unwrap();
            match e.kind.as_str() {
                "rates" => {
                    let a: Vec<f64> = serde_json::from_value(e.value).unwrap_or_default();
                    if a.len() == 3 {
                        self.set_rates(a[0], a[1], a[2]);
                    }
                }
                "payload" => self.set_payload(e.value.as_f64().unwrap_or(0.0)),
                "upgrades" => {
                    let _ = self.apply_upgrades(&e.value.to_string());
                }
                "spawn" => {
                    let _ = self.spawn_enemies(&e.value.to_string());
                }
                "clear" => self.clear_enemies(),
                "aim" => {
                    let a = vec3(&e.value);
                    self.set_aim(a.x, a.y, a.z);
                }
                "gun" => {
                    let a = vec3(&e.value);
                    self.fire_gun(a.x, a.y, a.z);
                }
                "missile" => {
                    let a = vec3(&e.value);
                    self.fire_missile(a.x, a.y, a.z);
                }
                "flare" => {
                    self.fire_flare();
                }
                _ => {}
            }
        }
        while self.pending_inputs.front().is_some_and(|r| r[0] as u64 <= self.step_count) {
            let r = self.pending_inputs.pop_front().unwrap();
            self.set_input(r[1], r[2], r[3], r[4]);
            let _ = self.set_mode(r[5] as i32);
        }
    }

    fn step_once(&mut self) {
        self.apply_pending();
        let dt = self.cfg.sim.dt;
        let pre_pos = self.state.pos;
        let pre_vel = self.state.vel;
        let terrain_z = self.terrain.height_at(pre_pos.x, pre_pos.y);
        let g = gravity_at(&self.cfg.environment.gravity, pre_pos.z);
        let rho = density_at(
            &self.cfg.environment.atmosphere,
            &self.cfg.environment.gravity,
            pre_pos.z,
            &mut self.exprs,
        );

        let dead = self.crashed || self.out.battery_pct <= 0.0;
        let cmd = if dead {
            [0.0; 4]
        } else {
            let ctx = Ctx { state: &self.state, cfg: &self.cfg, g, rho, dt, ground_z: terrain_z };
            self.ctrl.compute(&ctx, self.input, self.mode, &self.rates)
        };

        let airspeed = (self.state.vel - self.out.wind).length();
        let wind = self.wind.sample(&self.cfg.environment.wind, pre_pos.z, terrain_z, airspeed, dt);
        self.out = step_physics(&mut self.state, cmd, wind, &self.terrain, &self.cfg, &mut self.exprs, dt);
        self.step_count += 1;

        // Ground contact (step_physics already clamped position and zeroed vertical velocity).
        let post_ground = self.terrain.height_at(self.state.pos.x, self.state.pos.y);
        let mut grounded = self.state.pos.z - post_ground <= GROUNDED_AGL;
        if self.state.pos.z <= post_ground + 1e-9 && pre_vel.z < -MIN_REPORTED_IMPACT {
            self.register_impact(-pre_vel.z, GROUND_SAFE_SPEED, GROUND_DAMAGE_PER_MPS, GROUND_CRASH_SPEED);
        }

        // Obstacle contact.
        if !self.obstacles.is_empty() {
            let p = self.state.pos;
            if let Some(i) = self.first_hit(p) {
                let top = self.obstacles.top(i);
                if pre_pos.z >= top - 0.5 && pre_vel.z <= 0.0 {
                    // Came down onto the top: rest on it.
                    self.state.pos.z = top;
                    self.state.vel.z = 0.0;
                    grounded = true;
                    if pre_vel.z < -MIN_REPORTED_IMPACT {
                        self.register_impact(-pre_vel.z, GROUND_SAFE_SPEED, GROUND_DAMAGE_PER_MPS, GROUND_CRASH_SPEED);
                    }
                } else if pre_vel.length() > MIN_REPORTED_IMPACT {
                    self.register_impact(
                        pre_vel.length(),
                        OBSTACLE_SAFE_SPEED,
                        OBSTACLE_DAMAGE_PER_MPS,
                        OBSTACLE_CRASH_SPEED,
                    );
                    self.slide_off(pre_pos);
                    self.state.omega_body *= 0.2;
                } else {
                    self.slide_off(pre_pos);
                }
            }
        }
        self.grounded = grounded;
        self.apply_border();
        let pl = self.pl();
        let env = combat::Env { obs: &self.obstacles, terr: &self.terrain, size: self.cfg.world.size_m };
        self.combat.step(&env, &pl, dt, self.step_count);
        let d = self.combat.take_player_damage();
        if d > 0.0 {
            self.damage = (self.damage + d).min(100.0);
            if self.damage >= 100.0 {
                self.crashed = true;
            }
        }
    }

    fn border_limit(&self) -> f64 {
        0.46 * self.cfg.world.size_m
    }

    /// True while the drone is beyond the soft border (0.46 * size_m on either axis).
    pub fn outside_border(&self) -> bool {
        let b = self.border_limit();
        self.state.pos.x.abs() > b || self.state.pos.y.abs() > b
    }

    /// Gentle spring + damping back toward the play area, hard clamp at 0.5 * size_m.
    fn apply_border(&mut self) {
        let b = self.border_limit();
        let hard = 0.5 * self.cfg.world.size_m;
        let dt = self.cfg.sim.dt;
        for axis in 0..2 {
            let p = if axis == 0 { self.state.pos.x } else { self.state.pos.y };
            let e = p.abs() - b;
            if e <= 0.0 {
                continue;
            }
            let s = p.signum();
            let v = if axis == 0 { &mut self.state.vel.x } else { &mut self.state.vel.y };
            *v -= s * (0.6 * e).min(12.0) * dt;
            if *v * s > 0.0 {
                *v *= 1.0 - (1.5 * dt).min(1.0);
            }
            if p.abs() > hard {
                if *v * s > 0.0 {
                    *v = 0.0;
                }
                if axis == 0 {
                    self.state.pos.x = s * hard;
                } else {
                    self.state.pos.y = s * hard;
                }
            }
        }
    }

    // ---------------------------------------------------------------- combat API

    fn pl(&self) -> combat::Pl {
        combat::Pl { pos: self.state.pos, vel: self.state.vel, alive: !self.crashed }
    }

    /// `[{type:"hunter"|"courier",x,y,z,difficulty}]`; returns the new enemy ids.
    pub fn spawn_enemies(&mut self, json_str: &str) -> Result<Vec<f64>, String> {
        let v: Value = serde_json::from_str(json_str).map_err(|e| format!("invalid enemies json: {e}"))?;
        let env = combat::Env { obs: &self.obstacles, terr: &self.terrain, size: self.cfg.world.size_m };
        let ids = self.combat.spawn(&env, &v)?;
        self.push_event("spawn", v);
        Ok(ids)
    }

    pub fn clear_enemies(&mut self) {
        self.combat.clear();
        self.push_event("clear", Value::Null);
    }

    /// Camera/aim axis used by the seeker (recorded only when it changed noticeably).
    pub fn set_aim(&mut self, x: f64, y: f64, z: f64) {
        let a = DVec3::new(x, y, z);
        if !a.is_finite() || a.length() < 1e-9 {
            return;
        }
        if a.normalize().dot(self.combat.aim) < 0.99995 {
            self.combat.set_aim(a);
            self.push_event("aim", json!([x, y, z]));
        }
    }

    pub fn fire_gun(&mut self, x: f64, y: f64, z: f64) {
        let a = DVec3::new(x, y, z);
        if self.crashed || !a.is_finite() || a.length() < 1e-9 || !self.combat.can_gun() {
            return;
        }
        self.push_event("gun", json!([x, y, z]));
        let pl = self.pl();
        self.combat.fire_gun(&pl, a);
    }

    pub fn fire_missile(&mut self, x: f64, y: f64, z: f64) -> bool {
        let a = DVec3::new(x, y, z);
        if self.crashed || !a.is_finite() || a.length() < 1e-9 || !self.combat.can_missile() {
            return false;
        }
        self.push_event("missile", json!([x, y, z]));
        let pl = self.pl();
        self.combat.fire_missile(&pl, a);
        true
    }

    pub fn fire_flare(&mut self) -> bool {
        if self.crashed || !self.combat.can_flare() {
            return false;
        }
        self.push_event("flare", Value::Null);
        let pl = self.pl();
        self.combat.fire_flare(&pl);
        true
    }

    /// Flat entity list, stride 12, see CONTRACT.md.
    pub fn entities(&self) -> Vec<f64> {
        self.combat.entities()
    }

    pub fn drain_events_json(&mut self) -> String {
        Value::Array(self.combat.drain_events()).to_string()
    }

    /// `[state(0 none,1 acquiring,2 locked), target_id, progress 0..1]`.
    pub fn lock_status(&self) -> Vec<f64> {
        self.combat.lock_status().to_vec()
    }

    /// `[gun_heat 0..1, overheated, missiles_left, flares_left, missile_cooldown_s]`.
    pub fn weapon_status(&self) -> Vec<f64> {
        let c = &self.combat;
        vec![c.heat, f64::from(c.overheated), c.missiles_left as f64, c.flares_left as f64, c.missile_cd]
    }

    /// Side contact: undo the horizontal move and stop horizontal motion (vertical is kept so the
    /// drone slides down the obstacle instead of hanging on it).
    fn slide_off(&mut self, pre_pos: DVec3) {
        self.state.pos.x = pre_pos.x;
        self.state.pos.y = pre_pos.y;
        self.state.vel.x = 0.0;
        self.state.vel.y = 0.0;
    }

    fn first_hit(&self, p: DVec3) -> Option<usize> {
        (0..self.obstacles.items.len()).find(|&i| {
            let o = &self.obstacles.items[i];
            let top = self.obstacles.top(i);
            let base = top - o.height;
            p.z <= top && p.z >= base - 1.0 && footprint_dist(o, p.x, p.y) <= DRONE_RADIUS_M
        })
    }

    fn register_impact(&mut self, speed: f64, safe: f64, per_mps: f64, crash_speed: f64) {
        self.last_impact = speed;
        if speed > safe {
            self.damage = (self.damage + (speed - safe) * per_mps).min(100.0);
        }
        if speed >= crash_speed || self.damage >= 100.0 {
            self.crashed = true;
        }
    }

    /// Distance to the nearest obstacle volume (1e6 when there are none).
    pub fn nearest_obstacle_dist(&self) -> f64 {
        let p = self.state.pos;
        let mut best = 1e6_f64;
        for (i, o) in self.obstacles.items.iter().enumerate() {
            let top = self.obstacles.top(i);
            let base = top - o.height;
            let dh = footprint_dist(o, p.x, p.y);
            let dz = (p.z - top).max(base - p.z).max(0.0);
            best = best.min(dh.hypot(dz));
        }
        best
    }

    /// Flat state vector, see CONTRACT.md (28 values).
    pub fn state(&self) -> Vec<f64> {
        let s = &self.state;
        let ground = self.terrain.height_at(s.pos.x, s.pos.y);
        vec![
            s.t,
            s.pos.x,
            s.pos.y,
            s.pos.z,
            s.quat.w,
            s.quat.x,
            s.quat.y,
            s.quat.z,
            s.vel.x,
            s.vel.y,
            s.vel.z,
            s.omega_body.x,
            s.omega_body.y,
            s.omega_body.z,
            s.motor_omega[0],
            s.motor_omega[1],
            s.motor_omega[2],
            s.motor_omega[3],
            self.out.thrust_n,
            self.out.power_w,
            self.out.battery_wh,
            self.out.battery_pct,
            self.damage,
            f64::from(self.crashed),
            f64::from(self.grounded),
            self.last_impact,
            ground,
            self.nearest_obstacle_dist(),
        ]
    }

    pub fn obstacles_json(&self) -> String {
        let items: Vec<Value> = self
            .obstacles
            .items
            .iter()
            .enumerate()
            .map(|(i, o)| {
                let mut v = serde_json::to_value(o).unwrap_or(Value::Null);
                v["base_z"] = json!(self.obstacles.top(i) - o.height);
                v
            })
            .collect();
        Value::Array(items).to_string()
    }

    /// `{size_m, n, heights}`; heights row-major, `heights[j*n+i]` at
    /// `x = -size/2 + i*size/(n-1)`, `y = -size/2 + j*size/(n-1)`.
    pub fn terrain_grid_json(&self, n: usize) -> String {
        let n = n.clamp(2, 1024);
        let size = self.cfg.world.size_m;
        let mut heights = Vec::with_capacity(n * n);
        for j in 0..n {
            let y = -size / 2.0 + j as f64 * size / (n - 1) as f64;
            for i in 0..n {
                let x = -size / 2.0 + i as f64 * size / (n - 1) as f64;
                heights.push(self.terrain.height_at(x, y));
            }
        }
        json!({"size_m": size, "n": n, "heights": heights}).to_string()
    }

    pub fn recording_json(&self) -> String {
        json!({
            "engine_version": ENGINE_VERSION,
            "seed": self.seed,
            "config": self.base_cfg,
            "dt": self.cfg.sim.dt,
            "inputs": self.inputs,
            "events": self.events,
        })
        .to_string()
    }

    /// Builds a sim that re-applies the recorded inputs/events at their step indices as it is
    /// stepped, reproducing the original run bit for bit.
    pub fn replay(recording_json: &str) -> Result<GameSim, String> {
        let v: Value = serde_json::from_str(recording_json).map_err(|e| format!("invalid recording: {e}"))?;
        let seed = v["seed"].as_u64().ok_or("recording.seed missing")?;
        let cfg: SimConfig =
            serde_json::from_value(v["config"].clone()).map_err(|e| format!("recording.config: {e}"))?;
        let mut sim = Self::build(cfg, seed)?;
        let rows: Vec<InputRow> =
            serde_json::from_value(v["inputs"].clone()).map_err(|e| format!("recording.inputs: {e}"))?;
        sim.pending_inputs = rows.into();
        if !v["events"].is_null() {
            let ev: Vec<RecEvent> =
                serde_json::from_value(v["events"].clone()).map_err(|e| format!("recording.events: {e}"))?;
            sim.pending_events = ev.into();
        }
        Ok(sim)
    }
}
