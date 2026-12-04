//! Deterministic combat engine: AI enemies, player gun, proportional-navigation missiles, flares.
//!
//! Everything here is a pure function of (seed, recorded events, player state), so replays stay
//! bit exact. Non-input changes (spawn, fire, aim) are recorded by `GameSim` as events.

use std::f64::consts::PI;

use glam::DVec3;
use serde_json::{json, Value};
use sim_core::obstacles::{footprint_dist, ObstacleSet};
use sim_core::terrain::Terrain;

pub const AI_EVERY: u64 = 20;
const AVOID_EVERY: u64 = 5;

pub const PATROL: u8 = 0;
pub const DETECT: u8 = 1;
pub const ATTACK: u8 = 2; // Courier: Flee
pub const SEARCH: u8 = 3;
pub const EVADE: u8 = 4;

const ENEMY_R: f64 = 1.5;
const PLAYER_R: f64 = 1.0;
const PLAYER_BULLET_SPEED: f64 = 250.0;
const ENEMY_BULLET_SPEED: f64 = 140.0;
const PLAYER_BULLET_DMG: f64 = 12.0;

// ---------------------------------------------------------------- rng

#[derive(Debug, Clone)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed ^ 0x9E37_79B9_7F4A_7C15)
    }
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in [0, 1).
    pub fn f(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.f()
    }
}

fn cone_dir(rng: &mut Rng, dir: DVec3, half_angle: f64) -> DVec3 {
    let helper = if dir.z.abs() < 0.9 { DVec3::Z } else { DVec3::X };
    let u = dir.cross(helper).normalize_or_zero();
    let v = dir.cross(u);
    let r = half_angle.tan() * rng.f().sqrt();
    let ph = rng.f() * 2.0 * PI;
    (dir + u * (ph.cos() * r) + v * (ph.sin() * r)).normalize_or_zero()
}

// ---------------------------------------------------------------- geometry

pub struct Env<'a> {
    pub obs: &'a ObstacleSet,
    pub terr: &'a Terrain,
    pub size: f64,
}

pub fn seg_sphere_t(a: DVec3, b: DVec3, c: DVec3, r: f64) -> Option<f64> {
    let d = b - a;
    let f = a - c;
    let cc = f.length_squared() - r * r;
    if cc <= 0.0 {
        return Some(0.0);
    }
    let aa = d.length_squared();
    if aa < 1e-12 {
        return None;
    }
    let bb = 2.0 * f.dot(d);
    let disc = bb * bb - 4.0 * aa * cc;
    if disc < 0.0 {
        return None;
    }
    let t = (-bb - disc.sqrt()) / (2.0 * aa);
    (0.0..=1.0).contains(&t).then_some(t)
}

pub fn seg_point_dist(a: DVec3, b: DVec3, p: DVec3) -> f64 {
    let d = b - a;
    let l2 = d.length_squared();
    let t = if l2 < 1e-12 { 0.0 } else { ((p - a).dot(d) / l2).clamp(0.0, 1.0) };
    (a + d * t - p).length()
}

fn slab(a: f64, d: f64, lo: f64, hi: f64, t0: &mut f64, t1: &mut f64) -> bool {
    if d.abs() < 1e-12 {
        return a >= lo && a <= hi;
    }
    let (mut ta, mut tb) = ((lo - a) / d, (hi - a) / d);
    if ta > tb {
        std::mem::swap(&mut ta, &mut tb);
    }
    *t0 = t0.max(ta);
    *t1 = t1.min(tb);
    *t0 <= *t1
}

impl<'a> Env<'a> {
    pub fn base(&self, i: usize) -> f64 {
        self.obs.top(i) - self.obs.items[i].height
    }

    /// Entry parameter of the segment into the (margin-inflated) obstacle volume.
    pub fn seg_obstacle_t(&self, i: usize, a: DVec3, b: DVec3, m: f64) -> Option<f64> {
        let o = &self.obs.items[i];
        let boxy = matches!(o.kind.as_str(), "building" | "box");
        let (hx, hy) = if boxy { (o.half_x.abs(), o.half_y.abs()) } else { (o.radius.abs(), o.radius.abs()) };
        // 2D bbox reject
        if a.x.max(b.x) < o.x - hx - m
            || a.x.min(b.x) > o.x + hx + m
            || a.y.max(b.y) < o.y - hy - m
            || a.y.min(b.y) > o.y + hy + m
        {
            return None;
        }
        let d = b - a;
        let (mut t0, mut t1) = (0.0_f64, 1.0_f64);
        let (zlo, zhi) = (self.base(i) - m, self.obs.top(i) + m);
        if !slab(a.z, d.z, zlo, zhi, &mut t0, &mut t1) {
            return None;
        }
        if boxy {
            if !slab(a.x, d.x, o.x - hx - m, o.x + hx + m, &mut t0, &mut t1)
                || !slab(a.y, d.y, o.y - hy - m, o.y + hy + m, &mut t0, &mut t1)
            {
                return None;
            }
        } else {
            let r = hx + m;
            let (fx, fy) = (a.x - o.x, a.y - o.y);
            let aa = d.x * d.x + d.y * d.y;
            let cc = fx * fx + fy * fy - r * r;
            if aa < 1e-12 {
                if cc > 0.0 {
                    return None;
                }
            } else {
                let bb = 2.0 * (fx * d.x + fy * d.y);
                let disc = bb * bb - 4.0 * aa * cc;
                if disc < 0.0 {
                    return None;
                }
                let s = disc.sqrt();
                t0 = t0.max((-bb - s) / (2.0 * aa));
                t1 = t1.min((-bb + s) / (2.0 * aa));
                if t0 > t1 {
                    return None;
                }
            }
        }
        Some(t0)
    }

    pub fn obstacle_t(&self, a: DVec3, b: DVec3, m: f64) -> Option<(f64, usize)> {
        let mut best: Option<(f64, usize)> = None;
        for i in 0..self.obs.items.len() {
            if let Some(t) = self.seg_obstacle_t(i, a, b, m) {
                if best.is_none_or(|(bt, _)| t < bt) {
                    best = Some((t, i));
                }
            }
        }
        best
    }

    /// First parameter at which the segment is below terrain (+ clearance).
    pub fn terrain_t(&self, a: DVec3, b: DVec3, clear: f64) -> Option<f64> {
        let len = (b - a).length();
        let n = ((len / 4.0).ceil() as usize).max(1);
        for k in 0..=n {
            let t = k as f64 / n as f64;
            let p = a + (b - a) * t;
            if p.z < self.terr.height_at(p.x, p.y) + clear {
                return Some(t);
            }
        }
        None
    }

    pub fn los(&self, a: DVec3, b: DVec3) -> bool {
        self.obstacle_t(a, b, 0.0).is_none() && self.terrain_t(a, b, -0.3).is_none()
    }

    fn inside_obstacle(&self, p: DVec3, m: f64) -> Option<usize> {
        (0..self.obs.items.len()).find(|&i| {
            let o = &self.obs.items[i];
            p.z <= self.obs.top(i) + m && p.z >= self.base(i) - m && footprint_dist(o, p.x, p.y) <= m
        })
    }
}

// ---------------------------------------------------------------- missiles

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Target {
    None,
    Enemy(u32),
    Player,
    Flare(u32),
}

#[derive(Debug, Clone, Copy)]
pub struct MissileParams {
    pub n: f64,
    pub max_lat: f64,
    pub thrust: f64,
    pub burn: f64,
    pub vmax: f64,
    pub coast_decel: f64,
    pub fuse: f64,
    pub seek_cone: f64,
    pub seek_range: f64,
}

impl MissileParams {
    pub fn player() -> Self {
        Self { n: 3.5, max_lat: 70.0, thrust: 90.0, burn: 2.8, vmax: 220.0, coast_decel: 4.0, fuse: 4.5, seek_cone: 20f64.to_radians(), seek_range: 500.0 }
    }
    pub fn enemy() -> Self {
        Self { n: 3.5, max_lat: 30.0, thrust: 45.0, burn: 3.5, vmax: 110.0, coast_decel: 6.0, fuse: 3.5, seek_cone: 35f64.to_radians(), seek_range: 600.0 }
    }
}

#[derive(Debug, Clone)]
pub struct Missile {
    pub id: u32,
    pub owner: u8, // 0 player, 1 enemy
    pub pos: DVec3,
    pub prev: DVec3,
    pub vel: DVec3,
    pub target: Target,
    pub age: f64,
    pub lost_t: f64,
    pub p: MissileParams,
}

impl Missile {
    pub fn new(id: u32, owner: u8, pos: DVec3, vel: DVec3, target: Target, p: MissileParams) -> Self {
        Missile { id, owner, pos, prev: pos, vel, target, age: 0.0, lost_t: 0.0, p }
    }

    /// Advances one step. `tgt` is the (position, velocity) of the tracked target, if any.
    pub fn step(&mut self, tgt: Option<(DVec3, DVec3)>, dt: f64) {
        self.prev = self.pos;
        self.age += dt;
        let speed = self.vel.length().max(1e-6);
        let dir = self.vel / speed;
        let mut acc = DVec3::ZERO;
        if self.age < self.p.burn {
            if speed < self.p.vmax {
                acc += dir * self.p.thrust;
            }
        } else if speed > 25.0 {
            acc -= dir * self.p.coast_decel;
        }
        if self.age > 0.3 {
            if let Some((tp, tv)) = tgt {
                acc += pn_accel(self.pos, self.vel, tp, tv, self.p.n, self.p.max_lat);
            }
        }
        self.vel += acc * dt;
        let s = self.vel.length();
        if s > self.p.vmax {
            self.vel *= self.p.vmax / s;
        }
        self.pos += self.vel * dt;
    }
}

/// Pure proportional navigation: `a = N * (omega x v_m)`, lateral accel clamped to `cap`.
pub fn pn_accel(mpos: DVec3, mvel: DVec3, tpos: DVec3, tvel: DVec3, n: f64, cap: f64) -> DVec3 {
    let r = tpos - mpos;
    let vr = tvel - mvel;
    let omega = r.cross(vr) / r.length_squared().max(1.0);
    let a = omega.cross(mvel) * n;
    let l = a.length();
    if l > cap {
        a * (cap / l)
    } else {
        a
    }
}

// ---------------------------------------------------------------- entities

#[derive(Debug, Clone)]
pub struct Enemy {
    pub id: u32,
    pub kind: u8, // 0 hunter, 1 courier
    pub pos: DVec3,
    pub vel: DVec3,
    pub hp: f64,
    pub max_hp: f64,
    pub state: u8,
    pub diff: f64,
    pub facing: DVec3,
    pub home: DVec3,
    pub wp: DVec3,
    pub last_known: DVec3,
    pub has_known: bool,
    pub mem_t: f64,
    pub state_t: f64,
    pub react_t: f64,
    pub token: bool,
    pub orbit_dir: f64,
    pub charging: bool,
    pub charge_t: f64,
    pub cooldown: f64,
    pub burst_left: u32,
    pub shot_t: f64,
    pub missile_cd: f64,
    pub missile_charge: f64,
    pub hurt: bool,
    pub evade_cd: f64,
    pub evade_target: DVec3,
    pub flee_goal: DVec3,
    pub avoid: DVec3,
    pub sees: bool,
    pub age: f64,
}

impl Enemy {
    fn limits(&self) -> (f64, f64, f64) {
        if self.kind == 0 {
            (30.0, 28.0, 2.4)
        } else {
            (24.0, 22.0, 2.6)
        }
    }
}

#[derive(Debug, Clone)]
pub struct Bullet {
    pub id: u32,
    pub owner: u8,
    pub pos: DVec3,
    pub vel: DVec3,
    pub life: f64,
}

#[derive(Debug, Clone)]
pub struct Flare {
    pub id: u32,
    pub pos: DVec3,
    pub vel: DVec3,
    pub life: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct Pl {
    pub pos: DVec3,
    pub vel: DVec3,
    pub alive: bool,
}

pub struct Combat {
    rng: Rng,
    pub enemies: Vec<Enemy>,
    pub bullets: Vec<Bullet>,
    pub missiles: Vec<Missile>,
    pub flares: Vec<Flare>,
    next_id: u32,
    tick: u64,
    pub aim: DVec3,
    gun_cd: f64,
    pub heat: f64,
    pub overheated: bool,
    pub missile_cd: f64,
    flare_cd: f64,
    pub missiles_left: u32,
    pub flares_left: u32,
    lock_cand: Option<u32>,
    lock_t: f64,
    lock_miss: f64,
    pub lock_target: Option<u32>,
    ev: Vec<Value>,
    player_damage: f64,
}

pub const LOCK_TIME: f64 = 1.5;

impl Combat {
    pub fn new(seed: u64) -> Self {
        Combat {
            rng: Rng::new(seed ^ 0xC0FF_EE00_D15E_A5E5),
            enemies: Vec::new(),
            bullets: Vec::new(),
            missiles: Vec::new(),
            flares: Vec::new(),
            next_id: 1,
            tick: 0,
            aim: DVec3::X,
            gun_cd: 0.0,
            heat: 0.0,
            overheated: false,
            missile_cd: 0.0,
            flare_cd: 0.0,
            missiles_left: 8,
            flares_left: 12,
            lock_cand: None,
            lock_t: 0.0,
            lock_miss: 0.0,
            lock_target: None,
            ev: Vec::new(),
            player_damage: 0.0,
        }
    }

    fn id(&mut self) -> u32 {
        let i = self.next_id;
        self.next_id += 1;
        i
    }

    pub fn take_player_damage(&mut self) -> f64 {
        std::mem::take(&mut self.player_damage)
    }

    pub fn drain_events(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.ev)
    }

    pub fn clear(&mut self) {
        self.enemies.clear();
        self.bullets.clear();
        self.missiles.clear();
        self.flares.clear();
        self.lock_cand = None;
        self.lock_target = None;
        self.lock_t = 0.0;
    }

    fn emit(&mut self, v: Value) {
        let mut v = v;
        v["step"] = json!(self.tick);
        self.ev.push(v);
    }

    /// 0 none, 1 acquiring, 2 locked.
    pub fn lock_status(&self) -> [f64; 3] {
        if let Some(id) = self.lock_target {
            [2.0, id as f64, 1.0]
        } else if let Some(id) = self.lock_cand {
            [1.0, id as f64, (self.lock_t / LOCK_TIME).clamp(0.0, 1.0)]
        } else {
            [0.0, 0.0, 0.0]
        }
    }

    pub fn set_aim(&mut self, aim: DVec3) {
        let a = aim.normalize_or_zero();
        if a.is_finite() && a != DVec3::ZERO {
            self.aim = a;
        }
    }

    // ------------------------------------------------------------ spawning

    pub fn spawn(&mut self, env: &Env, spec: &Value) -> Result<Vec<f64>, String> {
        let arr = spec.as_array().ok_or("spawn_enemies expects a JSON array")?;
        let mut ids = Vec::new();
        for s in arr {
            let kind = match &s["type"] {
                Value::String(t) if t.eq_ignore_ascii_case("courier") => 1u8,
                Value::String(t) if t.eq_ignore_ascii_case("hunter") => 0u8,
                Value::Number(n) => (n.as_f64().unwrap_or(0.0) >= 1.0) as u8,
                Value::Null => 0,
                _ => return Err("enemy type must be 'hunter' or 'courier'".into()),
            };
            let g = |k: &str| s[k].as_f64().filter(|v| v.is_finite()).unwrap_or(0.0);
            let diff = g("difficulty").clamp(0.0, 2.0);
            let mut pos = DVec3::new(g("x"), g("y"), g("z"));
            let ground = env.terr.height_at(pos.x, pos.y);
            pos.z = pos.z.max(ground + 3.0);
            for _ in 0..8 {
                if let Some(i) = env.inside_obstacle(pos, 2.0) {
                    pos.z = env.obs.top(i) + 4.0;
                } else {
                    break;
                }
            }
            let id = self.id();
            let hp = if kind == 0 { 100.0 } else { 60.0 };
            let od = if self.rng.f() < 0.5 { 1.0 } else { -1.0 };
            self.enemies.push(Enemy {
                id,
                kind,
                pos,
                vel: DVec3::ZERO,
                hp,
                max_hp: hp,
                state: PATROL,
                diff,
                facing: DVec3::X,
                home: pos,
                wp: pos,
                last_known: pos,
                has_known: false,
                mem_t: 99.0,
                state_t: 0.0,
                react_t: 0.0,
                token: false,
                orbit_dir: od,
                charging: false,
                charge_t: 0.0,
                cooldown: 1.0,
                burst_left: 0,
                shot_t: 0.0,
                missile_cd: 10.0,
                missile_charge: 0.0,
                hurt: false,
                evade_cd: 0.0,
                evade_target: pos,
                flee_goal: pos,
                avoid: DVec3::ZERO,
                sees: false,
                age: 0.0,
            });
            ids.push(id as f64);
        }
        Ok(ids)
    }

    // ------------------------------------------------------------ player weapons

    pub fn can_gun(&self) -> bool {
        self.gun_cd <= 0.0 && !self.overheated
    }

    pub fn fire_gun(&mut self, pl: &Pl, aim: DVec3) {
        self.set_aim(aim);
        if !self.can_gun() {
            return;
        }
        let spread = (0.5 + self.heat * 1.6).to_radians();
        let dir = cone_dir(&mut self.rng, self.aim, spread);
        let id = self.id();
        self.bullets.push(Bullet { id, owner: 0, pos: pl.pos + self.aim * 0.8, vel: pl.vel + dir * PLAYER_BULLET_SPEED, life: 2.0 });
        self.gun_cd = 0.05;
        self.heat += 0.035;
        if self.heat >= 1.0 {
            self.heat = 1.0;
            self.overheated = true;
        }
    }

    pub fn can_missile(&self) -> bool {
        self.missile_cd <= 0.0 && self.missiles_left > 0
    }

    pub fn fire_missile(&mut self, pl: &Pl, aim: DVec3) {
        self.set_aim(aim);
        if !self.can_missile() {
            return;
        }
        let target = self.lock_target.map_or(Target::None, Target::Enemy);
        let id = self.id();
        self.missiles.push(Missile::new(id, 0, pl.pos + self.aim * 1.0, pl.vel + self.aim * 30.0, target, MissileParams::player()));
        self.missiles_left -= 1;
        self.missile_cd = 1.5;
        self.lock_t = 0.0;
        self.lock_cand = None;
        self.lock_target = None;
    }

    pub fn can_flare(&self) -> bool {
        self.flare_cd <= 0.0 && self.flares_left > 0
    }

    pub fn fire_flare(&mut self, pl: &Pl) {
        if !self.can_flare() {
            return;
        }
        let id = self.id();
        let j = DVec3::new(self.rng.range(-1.0, 1.0), self.rng.range(-1.0, 1.0), self.rng.range(-0.5, 0.5)) * 8.0;
        self.flares.push(Flare { id, pos: pl.pos, vel: pl.vel * 0.5 + j + DVec3::new(0.0, 0.0, -3.0), life: 5.0 });
        self.flares_left -= 1;
        self.flare_cd = 0.4;
        // Divert enemy missiles that are still far enough away.
        let mut ds = Vec::new();
        for (k, m) in self.missiles.iter().enumerate() {
            if m.owner == 1 && m.target == Target::Player && (m.pos - pl.pos).length() > 25.0 {
                ds.push(k);
            }
        }
        for k in ds {
            if self.rng.f() < 0.8 {
                self.missiles[k].target = Target::Flare(id);
                self.missiles[k].lost_t = 0.0;
            }
        }
    }

    // ------------------------------------------------------------ damage

    fn damage_enemy(&mut self, idx: usize, dmg: f64, src: &str) {
        let (id, kind, pos, killed, hp) = {
            let e = &mut self.enemies[idx];
            if e.hp <= 0.0 {
                return;
            }
            e.hp -= dmg;
            e.hurt = true;
            (e.id, e.kind, e.pos, e.hp <= 0.0, e.hp.max(0.0))
        };
        self.emit(json!({"t":"hit","id":id,"dmg":dmg,"hp":hp,"src":src,"x":pos.x,"y":pos.y,"z":pos.z}));
        if killed {
            self.emit(json!({"t":"kill","id":id,"type":kind,"by":src,"x":pos.x,"y":pos.y,"z":pos.z}));
        }
    }

    fn hurt_player(&mut self, dmg: f64, src: &str) {
        self.player_damage += dmg;
        self.emit(json!({"t":"player_hit","dmg":dmg,"src":src}));
    }

    fn explode(&mut self, pos: DVec3, owner: u8, pl: &Pl) {
        self.emit(json!({"t":"explosion","x":pos.x,"y":pos.y,"z":pos.z,"owner":owner}));
        if owner == 0 {
            for i in 0..self.enemies.len() {
                let d = (self.enemies[i].pos - pos).length();
                if d < 9.0 {
                    self.damage_enemy(i, 150.0 * (1.0 - d / 9.0), "missile");
                }
            }
        } else if pl.alive {
            let d = (pl.pos - pos).length();
            if d < 8.0 {
                self.hurt_player(80.0 * (1.0 - d / 8.0), "missile");
            }
        }
    }

    // ------------------------------------------------------------ main step

    pub fn step(&mut self, env: &Env, pl: &Pl, dt: f64, tick: u64) {
        self.tick = tick;
        self.gun_cd = (self.gun_cd - dt).max(0.0);
        self.missile_cd = (self.missile_cd - dt).max(0.0);
        self.flare_cd = (self.flare_cd - dt).max(0.0);
        self.heat = (self.heat - 0.25 * dt).max(0.0);
        if self.overheated && self.heat < 0.4 {
            self.overheated = false;
        }
        if self.enemies.is_empty() && self.bullets.is_empty() && self.missiles.is_empty() && self.flares.is_empty() {
            return;
        }

        if tick % AVOID_EVERY == 0 {
            self.update_lock(env, pl, dt * AVOID_EVERY as f64);
        }

        let others: Vec<(u32, DVec3)> = self.enemies.iter().map(|e| (e.id, e.pos)).collect();
        let mut attackers: Vec<(f64, u32)> = Vec::new();
        for i in 0..self.enemies.len() {
            let mut e = self.enemies[i].clone();
            if (tick + e.id as u64) % AI_EVERY == 0 {
                self.tick_ai(&mut e, env, pl);
            }
            if (tick + e.id as u64) % AVOID_EVERY == 0 {
                e.avoid = avoid_accel(env, &e);
            }
            self.steer(&mut e, env, pl, dt, &others);
            self.enemies[i] = e;
        }
        if tick % AI_EVERY == 0 {
            for e in &self.enemies {
                if e.kind == 0 && e.state == ATTACK {
                    attackers.push(((e.pos - pl.pos).length(), e.id));
                }
            }
            attackers.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
            for e in &mut self.enemies {
                let k = attackers.iter().position(|a| a.1 == e.id);
                match k {
                    Some(k) if k < 2 => {
                        e.token = true;
                        e.orbit_dir = if k == 0 { 1.0 } else { -1.0 };
                    }
                    _ => e.token = false,
                }
            }
        }

        self.update_bullets(env, pl, dt);
        self.update_missiles(env, pl, dt);
        for f in &mut self.flares {
            f.life -= dt;
            f.vel.z -= 3.0 * dt;
            f.vel *= 1.0 - 0.3 * dt;
            f.pos += f.vel * dt;
        }
        self.flares.retain(|f| f.life > 0.0);
        self.enemies.retain(|e| e.hp > 0.0);
    }

    // ------------------------------------------------------------ player seeker

    fn update_lock(&mut self, env: &Env, pl: &Pl, dt: f64) {
        let cos_c = 15f64.to_radians().cos();
        let mut cand: Option<(f64, u32)> = None;
        for e in &self.enemies {
            let to = e.pos - pl.pos;
            let d = to.length();
            if d > 700.0 || d < 5.0 {
                continue;
            }
            let c = to.dot(self.aim) / d;
            if c >= cos_c && env.los(pl.pos, e.pos) && cand.is_none_or(|(bc, _)| c > bc) {
                cand = Some((c, e.id));
            }
        }
        let cand_id = cand.map(|c| c.1);
        if cand_id.is_some() && cand_id == self.lock_cand {
            self.lock_miss = 0.0;
            self.lock_t += dt;
            if self.lock_target.is_none() && self.lock_t >= LOCK_TIME {
                self.lock_target = cand_id;
                self.emit(json!({"t":"lock_acquired","id":cand_id.unwrap()}));
            }
        } else {
            self.lock_miss += dt;
            if self.lock_miss > 0.2 {
                if let Some(id) = self.lock_target.take() {
                    self.emit(json!({"t":"lock_lost","id":id}));
                }
                self.lock_cand = cand_id;
                self.lock_t = 0.0;
                self.lock_miss = 0.0;
            }
        }
    }

    // ------------------------------------------------------------ AI decisions

    fn can_see(&self, e: &Enemy, env: &Env, pl: &Pl) -> bool {
        let to = pl.pos - e.pos;
        let d = to.length();
        let range = 260.0 + 60.0 * e.diff;
        if d > range {
            return false;
        }
        let engaged = e.state == ATTACK || e.state == DETECT;
        if !(engaged && d < 80.0) && e.facing.dot(to / d.max(1e-6)) < 65f64.to_radians().cos() {
            return false;
        }
        env.los(e.pos, pl.pos)
    }

    fn tick_ai(&mut self, e: &mut Enemy, env: &Env, pl: &Pl) {
        let dt = AI_EVERY as f64 * 0.002;
        let to = pl.pos - e.pos;
        let d = to.length();
        let sees = pl.alive && self.can_see(e, env, pl);
        e.sees = sees;
        e.state_t += dt;
        e.evade_cd = (e.evade_cd - dt).max(0.0);
        if sees {
            e.last_known = pl.pos + pl.vel * 0.5;
            e.has_known = true;
            e.mem_t = 0.0;
        } else {
            e.mem_t += dt;
        }
        let react = (0.7 - 0.25 * e.diff).max(0.15);
        let ground = env.terr.height_at(e.pos.x, e.pos.y);
        let lim = env.size * 0.40;

        // Damage reaction.
        if e.hurt {
            e.hurt = false;
            if e.hp < e.max_hp * 0.65 && e.evade_cd <= 0.0 && e.state != EVADE {
                self.enter_evade(e, env, pl);
            } else if e.kind == 0 && (e.state == PATROL || e.state == SEARCH) {
                e.last_known = pl.pos;
                e.has_known = true;
                e.mem_t = 0.0;
                e.state = DETECT;
                e.state_t = 0.0;
                e.react_t = react;
            } else if e.kind == 1 && e.state == PATROL {
                e.state = ATTACK;
                e.state_t = 0.0;
            }
        }

        if e.kind == 0 {
            match e.state {
                PATROL => {
                    if e.state_t > 12.0 || (e.wp - e.pos).length() < 12.0 {
                        self.new_waypoint(e, env, lim);
                        e.state_t = 0.0;
                    }
                    if sees {
                        e.state = DETECT;
                        e.state_t = 0.0;
                        e.react_t = react;
                    }
                }
                DETECT => {
                    e.react_t -= dt;
                    if !sees && e.mem_t > 1.0 {
                        e.state = PATROL;
                        e.state_t = 99.0;
                    } else if e.react_t <= 0.0 {
                        e.state = ATTACK;
                        e.state_t = 0.0;
                    }
                }
                ATTACK => {
                    if !sees && e.mem_t > 3.5 {
                        e.state = SEARCH;
                        e.state_t = 0.0;
                        e.token = false;
                        e.charging = false;
                    }
                    self.hunter_fire_decision(e, pl, d, sees);
                }
                SEARCH => {
                    if sees {
                        e.state = DETECT;
                        e.state_t = 0.0;
                        e.react_t = react * 0.5;
                    } else if e.state_t > 10.0 || (e.last_known - e.pos).length() < 15.0 {
                        e.state = PATROL;
                        e.home = e.pos;
                        e.state_t = 99.0;
                    }
                }
                _ => {
                    // EVADE
                    if e.state_t > 3.0 || (e.state_t > 1.0 && !sees) {
                        e.state = if sees { ATTACK } else { SEARCH };
                        e.state_t = 0.0;
                    }
                }
            }
            e.last_known.z = e.last_known.z.max(ground + 5.0);
        } else {
            // Courier
            match e.state {
                PATROL => {
                    if e.state_t > 12.0 || (e.wp - e.pos).length() < 12.0 {
                        self.new_waypoint(e, env, lim);
                        e.state_t = 0.0;
                    }
                    if (sees && d < 300.0) || (pl.alive && d < 100.0) {
                        e.state = ATTACK;
                        e.state_t = 0.0;
                    }
                }
                ATTACK | EVADE => {
                    if e.state == EVADE && e.state_t > 3.0 {
                        e.state = ATTACK;
                        e.state_t = 0.0;
                    }
                    if !sees && d > 150.0 && e.mem_t > 5.0 {
                        e.state = PATROL;
                        e.home = e.pos;
                        e.state_t = 99.0;
                    }
                    self.courier_goal(e, env, pl, lim);
                }
                _ => e.state = PATROL,
            }
        }
    }

    fn new_waypoint(&mut self, e: &mut Enemy, env: &Env, lim: f64) {
        let x = (e.home.x + self.rng.range(-80.0, 80.0)).clamp(-lim, lim);
        let y = (e.home.y + self.rng.range(-80.0, 80.0)).clamp(-lim, lim);
        let z = env.terr.height_at(x, y) + self.rng.range(12.0, 40.0);
        e.wp = DVec3::new(x, y, z);
    }

    fn hunter_fire_decision(&mut self, e: &mut Enemy, pl: &Pl, d: f64, sees: bool) {
        if e.charging && !sees && e.mem_t > 0.5 {
            e.charging = false;
        }
        let facing_ok = e.facing.dot((pl.pos - e.pos) / d.max(1e-6)) > 0.85;
        let idle = !e.charging && e.burst_left == 0 && e.missile_charge <= 0.0;
        if e.token && sees && idle && e.cooldown <= 0.0 && d < 170.0 && facing_ok {
            e.charging = true;
            e.charge_t = (0.7 - 0.12 * e.diff).max(0.35);
            self.emit(json!({"t":"enemy_charge","id":e.id}));
        } else if e.token && sees && idle && e.diff >= 1.0 && e.missile_cd <= 0.0 && d > 70.0 && d < 350.0 && self.rng.f() < 0.1 {
            e.missile_charge = 1.3;
            e.missile_cd = 28.0 - 6.0 * e.diff;
            self.emit(json!({"t":"missile_warning","id":0,"enemy":e.id}));
        }
    }

    fn enter_evade(&mut self, e: &mut Enemy, env: &Env, pl: &Pl) {
        e.state = EVADE;
        e.state_t = 0.0;
        e.evade_cd = 8.0;
        e.token = false;
        e.charging = false;
        e.burst_left = 0;
        e.evade_target = hide_point(env, e.pos, pl.pos, 200.0, 6.0, false).unwrap_or_else(|| {
            let away = (e.pos - pl.pos).truncate().normalize_or_zero();
            let p = e.pos + DVec3::new(away.x, away.y, 0.0) * 80.0;
            DVec3::new(p.x, p.y, env.terr.height_at(p.x, p.y) + 4.0)
        });
    }

    fn courier_goal(&mut self, e: &mut Enemy, env: &Env, pl: &Pl, lim: f64) {
        let pp = pl.pos + pl.vel * 1.2;
        if let Some(h) = hide_point(env, e.pos, pp, 160.0, 0.0, true) {
            e.flee_goal = h;
        } else {
            let away = (e.pos - pp).truncate().normalize_or_zero();
            let p = e.pos + DVec3::new(away.x, away.y, 0.0) * 120.0;
            e.flee_goal = DVec3::new(p.x, p.y, env.terr.height_at(p.x, p.y) + 10.0);
        }
        e.flee_goal.x = e.flee_goal.x.clamp(-lim, lim);
        e.flee_goal.y = e.flee_goal.y.clamp(-lim, lim);
    }

    // ------------------------------------------------------------ steering (every step)

    fn steer(&mut self, e: &mut Enemy, env: &Env, pl: &Pl, dt: f64, others: &[(u32, DVec3)]) {
        let (vmax, amax, turn) = e.limits();
        e.age += dt;
        e.cooldown = (e.cooldown - dt).max(0.0);
        e.missile_cd = (e.missile_cd - dt).max(0.0);
        let to_pl = pl.pos - e.pos;
        let dist = to_pl.length().max(1e-6);

        // Weapons (hunters).
        if e.charging {
            e.charge_t -= dt;
            if e.charge_t <= 0.0 {
                e.charging = false;
                e.burst_left = 3;
                e.shot_t = 0.0;
                e.cooldown = (2.4 - 0.55 * e.diff).max(0.8) + self.rng.f() * 0.5;
                self.emit(json!({"t":"enemy_fire","id":e.id}));
            }
        }
        if e.burst_left > 0 {
            e.shot_t -= dt;
            if e.shot_t <= 0.0 && pl.alive {
                let tof = dist / ENEMY_BULLET_SPEED;
                let aim_pt = pl.pos + pl.vel * tof;
                let dir = (aim_pt - e.pos).normalize_or_zero();
                let err = (4.0 - 1.4 * e.diff).max(0.8).to_radians();
                let dir = cone_dir(&mut self.rng, dir, err);
                let id = self.id();
                self.bullets.push(Bullet { id, owner: 1, pos: e.pos + dir * 2.0, vel: e.vel + dir * ENEMY_BULLET_SPEED, life: 3.0 });
                e.burst_left -= 1;
                e.shot_t = 0.08;
            } else if !pl.alive {
                e.burst_left = 0;
            }
        }
        if e.missile_charge > 0.0 {
            e.missile_charge -= dt;
            if e.missile_charge <= 0.0 && pl.alive {
                let dir = to_pl / dist;
                let id = self.id();
                self.missiles.push(Missile::new(id, 1, e.pos + dir * 2.0, e.vel + dir * 35.0, Target::Player, MissileParams::enemy()));
                self.emit(json!({"t":"missile_warning","id":id,"enemy":e.id,"launched":true}));
            }
        }

        // Desired velocity.
        let toward = |from: DVec3, goal: DVec3, speed: f64| -> DVec3 {
            let d = goal - from;
            let l = d.length();
            if l < 1e-6 {
                DVec3::ZERO
            } else {
                d / l * speed.min(l * 0.7)
            }
        };
        let vd = match (e.kind, e.state) {
            (_, PATROL) => toward(e.pos, e.wp, vmax * 0.35),
            (0, DETECT) => DVec3::ZERO,
            (0, SEARCH) => toward(e.pos, e.last_known, vmax * 0.7),
            (0, ATTACK) => {
                let lead = pl.pos + pl.vel * (dist / vmax).min(1.5);
                let r = if e.token { 52.0 } else { 95.0 };
                let rel = DVec3::new(e.pos.x - lead.x, e.pos.y - lead.y, 0.0);
                let b = rel.y.atan2(rel.x) + e.orbit_dir * 0.5;
                let ring = DVec3::new(lead.x + r * b.cos(), lead.y + r * b.sin(), lead.z + 4.0 + 3.0 * (0.5 * e.age).sin());
                let mut v = toward(e.pos, ring, vmax);
                if dist < 32.0 {
                    v -= to_pl / dist * (32.0 - dist) * 1.5;
                }
                v
            }
            (_, EVADE) if e.kind == 0 => toward(e.pos, e.evade_target, vmax * 0.9),
            (_, _) => {
                // Courier flee / jink.
                let mut v = toward(e.pos, e.flee_goal, vmax);
                let side = DVec3::new(-v.y, v.x, 0.0).normalize_or_zero();
                v += side * vmax * 0.25 * (e.age * 1.7 + e.id as f64).sin();
                if e.state == EVADE {
                    v *= 1.2;
                }
                v
            }
        };

        let mut a = (vd - e.vel) / 0.5;
        for &(id, p) in others {
            if id == e.id {
                continue;
            }
            let d = e.pos - p;
            let l = d.length();
            if l < 18.0 && l > 1e-6 {
                a += d / l * ((18.0 - l) / 18.0) * amax * 0.8;
            }
        }
        // Avoidance has priority over the goal.
        let urg = (e.avoid.length() / amax).min(1.0);
        a = a * (1.0 - urg) + e.avoid;
        // Soft border for enemies.
        let lim = env.size * 0.43;
        for (p, k) in [(e.pos.x, 0), (e.pos.y, 1)] {
            if p.abs() > lim {
                let push = -p.signum() * (p.abs() - lim) * 2.0;
                if k == 0 {
                    a.x += push;
                } else {
                    a.y += push;
                }
            }
        }
        if a.length() > amax {
            a *= amax / a.length();
        }

        // Integrate.
        let old = e.pos;
        let v0 = e.vel;
        let mut v = (v0 + a * dt) * (1.0 - 0.15 * dt);
        let sp = v.length();
        if sp > vmax {
            v *= vmax / sp;
        }
        let (s0, s1) = (v0.length(), v.length());
        if s0 > 2.0 && s1 > 2.0 {
            let c = (v0.dot(v) / (s0 * s1)).clamp(-1.0, 1.0);
            let ang = c.acos();
            let maxang = turn * dt;
            if ang > maxang && ang > 1e-9 {
                let s = maxang / ang;
                let (n0, n1) = (v0 / s0, v / s1);
                let dir = (n0 * ((1.0 - s) * ang).sin() + n1 * (s * ang).sin()) / ang.sin();
                v = dir.normalize_or_zero() * s1;
            }
        }
        e.vel = v;
        e.pos += v * dt;

        // Hard backstops: ground, ceiling, obstacles.
        let g = env.terr.height_at(e.pos.x, e.pos.y);
        if e.pos.z < g + 2.0 {
            e.pos.z = g + 2.0;
            e.vel.z = e.vel.z.max(0.0);
        }
        if e.pos.z > g + 150.0 {
            e.pos.z = g + 150.0;
            e.vel.z = e.vel.z.min(0.0);
        }
        if let Some(i) = env.inside_obstacle(e.pos, 1.0) {
            let o = &env.obs.items[i];
            let away = DVec3::new(old.x - o.x, old.y - o.y, 0.0).normalize_or_zero();
            e.pos = old;
            e.vel = e.vel * 0.2 + away * 4.0;
        }

        // Facing.
        let want = if e.kind == 0 && (e.state == ATTACK || e.state == DETECT) && e.sees {
            to_pl / dist
        } else if e.vel.length() > 2.0 {
            e.vel.normalize()
        } else {
            e.facing
        };
        e.facing = (e.facing + (want - e.facing) * (6.0 * dt).min(1.0)).normalize_or(e.facing);
    }

    // ------------------------------------------------------------ projectiles

    fn update_bullets(&mut self, env: &Env, pl: &Pl, dt: f64) {
        let bullets = std::mem::take(&mut self.bullets);
        let mut keep = Vec::with_capacity(bullets.len());
        for mut b in bullets {
            let a = b.pos;
            let n = a + b.vel * dt;
            b.life -= dt;
            let mut best = 2.0;
            let mut kind = 0; // 0 world, 1 enemy, 2 player
            let mut who = 0usize;
            if let Some((t, _)) = env.obstacle_t(a, n, 0.0) {
                best = t;
            }
            if let Some(t) = env.terrain_t(a, n, 0.0) {
                best = best.min(t);
            }
            if b.owner == 0 {
                for (i, e) in self.enemies.iter().enumerate() {
                    if e.hp > 0.0 {
                        if let Some(t) = seg_sphere_t(a, n, e.pos, ENEMY_R) {
                            if t < best {
                                best = t;
                                kind = 1;
                                who = i;
                            }
                        }
                    }
                }
            } else if pl.alive {
                if let Some(t) = seg_sphere_t(a, n, pl.pos, PLAYER_R) {
                    if t < best {
                        best = t;
                        kind = 2;
                    }
                }
            }
            if best <= 1.0 {
                let p = a + (n - a) * best;
                self.emit(json!({"t":"impact","x":p.x,"y":p.y,"z":p.z,"k":kind}));
                if kind == 1 {
                    self.damage_enemy(who, PLAYER_BULLET_DMG, "gun");
                } else if kind == 2 {
                    let d = 4.0 + 1.0 * self.enemy_diff_hint();
                    self.hurt_player(d, "gun");
                }
                continue;
            }
            b.pos = n;
            if b.life > 0.0 {
                keep.push(b);
            }
        }
        self.bullets = keep;
    }

    fn enemy_diff_hint(&self) -> f64 {
        self.enemies.iter().map(|e| e.diff).fold(0.0, f64::max)
    }

    fn update_missiles(&mut self, env: &Env, pl: &Pl, dt: f64) {
        let missiles = std::mem::take(&mut self.missiles);
        let mut keep = Vec::with_capacity(missiles.len());
        for mut m in missiles {
            // Resolve target.
            let tgt = match m.target {
                Target::Enemy(id) => match self.enemies.iter().find(|e| e.id == id && e.hp > 0.0) {
                    Some(e) => Some((e.pos, e.vel)),
                    None => {
                        m.target = Target::None;
                        None
                    }
                },
                Target::Player => pl.alive.then_some((pl.pos, pl.vel)),
                Target::Flare(id) => match self.flares.iter().find(|f| f.id == id) {
                    Some(f) => Some((f.pos, f.vel)),
                    None => {
                        m.target = Target::None;
                        None
                    }
                },
                Target::None => None,
            };
            // Seeker gimbal limit.
            if let Some((tp, _)) = tgt {
                let los = (tp - m.pos).normalize_or_zero();
                let vd = m.vel.normalize_or_zero();
                if los.dot(vd) < 65f64.to_radians().cos() {
                    m.lost_t += dt;
                    if m.lost_t > 0.4 {
                        m.target = Target::None;
                    }
                } else {
                    m.lost_t = 0.0;
                }
            }
            // Reacquire.
            if m.target == Target::None && m.age > 0.6 && self.tick % AVOID_EVERY == 0 {
                let cosc = m.p.seek_cone.cos();
                let vd = m.vel.normalize_or_zero();
                if m.owner == 0 {
                    let mut best: Option<(f64, u32)> = None;
                    for e in &self.enemies {
                        let to = e.pos - m.pos;
                        let d = to.length();
                        if d < m.p.seek_range && d > 1.0 && to.dot(vd) / d >= cosc && env.los(m.pos, e.pos) && best.is_none_or(|b| d < b.0) {
                            best = Some((d, e.id));
                        }
                    }
                    if let Some((_, id)) = best {
                        m.target = Target::Enemy(id);
                    }
                } else if pl.alive {
                    let to = pl.pos - m.pos;
                    let d = to.length();
                    if d < m.p.seek_range && d > 1.0 && to.dot(vd) / d >= cosc && env.los(m.pos, pl.pos) {
                        m.target = Target::Player;
                    }
                }
            }
            let tgt = if m.target == Target::None { None } else { tgt };
            m.step(tgt, dt);

            // Detonation checks.
            let mut boom: Option<DVec3> = None;
            if let Some((t, _)) = env.obstacle_t(m.prev, m.pos, 0.0) {
                boom = Some(m.prev + (m.pos - m.prev) * t);
            } else if let Some(t) = env.terrain_t(m.prev, m.pos, 0.0) {
                boom = Some(m.prev + (m.pos - m.prev) * t);
            }
            if boom.is_none() && m.age > 0.3 {
                if m.owner == 0 {
                    for e in &self.enemies {
                        if e.hp > 0.0 && seg_point_dist(m.prev, m.pos, e.pos) <= m.p.fuse {
                            boom = Some(m.pos);
                            break;
                        }
                    }
                } else {
                    if pl.alive && seg_point_dist(m.prev, m.pos, pl.pos) <= m.p.fuse {
                        boom = Some(m.pos);
                    }
                    if boom.is_none() {
                        for f in &self.flares {
                            if seg_point_dist(m.prev, m.pos, f.pos) <= 3.0 {
                                boom = Some(f.pos);
                                break;
                            }
                        }
                    }
                }
            }
            if boom.is_none() && m.age > 12.0 {
                boom = Some(m.pos);
            }
            if let Some(p) = boom {
                self.explode(p, m.owner, pl);
            } else {
                keep.push(m);
            }
        }
        self.missiles = keep;
    }

    // ------------------------------------------------------------ export

    pub const STRIDE: usize = 12;

    pub fn entities(&self) -> Vec<f64> {
        let mut o = Vec::with_capacity((self.enemies.len() + self.bullets.len() + self.missiles.len() + self.flares.len()) * Self::STRIDE);
        for e in &self.enemies {
            let mut flags = 0.0;
            if e.charging || e.missile_charge > 0.0 {
                flags += 1.0;
            }
            if e.token {
                flags += 2.0;
            }
            if self.lock_target == Some(e.id) {
                flags += 4.0;
            }
            o.extend_from_slice(&[0.0, e.id as f64, e.pos.x, e.pos.y, e.pos.z, e.vel.x, e.vel.y, e.vel.z, e.hp, e.state as f64, e.kind as f64, flags]);
        }
        for b in &self.bullets {
            o.extend_from_slice(&[1.0, b.id as f64, b.pos.x, b.pos.y, b.pos.z, b.vel.x, b.vel.y, b.vel.z, b.owner as f64, b.life, 0.0, 0.0]);
        }
        for m in &self.missiles {
            let (tk, _) = match m.target {
                Target::None => (0.0, 0),
                Target::Enemy(i) => (1.0, i),
                Target::Player => (2.0, 0),
                Target::Flare(i) => (3.0, i),
            };
            o.extend_from_slice(&[2.0, m.id as f64, m.pos.x, m.pos.y, m.pos.z, m.vel.x, m.vel.y, m.vel.z, m.owner as f64, tk, m.age, (m.age < m.p.burn) as u8 as f64]);
        }
        for f in &self.flares {
            o.extend_from_slice(&[3.0, f.id as f64, f.pos.x, f.pos.y, f.pos.z, f.vel.x, f.vel.y, f.vel.z, f.life, 0.0, 0.0, 0.0]);
        }
        o
    }
}

// ---------------------------------------------------------------- helpers

/// Point behind an obstacle as seen from `threat` (to break line of sight). `low_only` restricts
/// to low obstacles and hugs them.
fn hide_point(env: &Env, pos: DVec3, threat: DVec3, range: f64, min_h: f64, low_only: bool) -> Option<DVec3> {
    let mut best: Option<(f64, DVec3)> = None;
    for (i, o) in env.obs.items.iter().enumerate() {
        if o.height < min_h || (low_only && o.height > 25.0) {
            continue;
        }
        let r = match o.kind.as_str() {
            "building" | "box" => o.half_x.abs().max(o.half_y.abs()) * 1.42,
            _ => o.radius.abs(),
        };
        let away = DVec3::new(o.x - threat.x, o.y - threat.y, 0.0).normalize_or_zero();
        if away == DVec3::ZERO {
            continue;
        }
        let p2 = DVec3::new(o.x, o.y, 0.0) + away * (r + 6.0);
        let (base, top) = (env.base(i), env.obs.top(i));
        let z = if low_only { (base + 2.0 + 0.5 * o.height).min(top - 1.0).max(base + 1.5) } else { pos.z.clamp(base + 2.0, (top - 1.0).max(base + 2.0)) };
        let hp = DVec3::new(p2.x, p2.y, z.max(env.terr.height_at(p2.x, p2.y) + 2.0));
        let dh = (hp - pos).length();
        if dh > range {
            continue;
        }
        if low_only && (hp - threat).length() < (pos - threat).length() * 0.8 {
            continue;
        }
        if best.is_none_or(|b| dh < b.0) {
            best = Some((dh, hp));
        }
    }
    best.map(|b| b.1)
}

fn avoid_accel(env: &Env, e: &Enemy) -> DVec3 {
    let (_, amax, _) = e.limits();
    let speed = e.vel.length();
    let dir = if speed > 1.0 { e.vel / speed } else { e.facing };
    let l = (speed * 1.6).clamp(14.0, 60.0);
    let m = 3.5;
    let rot = |d: DVec3, ang: f64| DVec3::new(d.x * ang.cos() - d.y * ang.sin(), d.x * ang.sin() + d.y * ang.cos(), d.z);
    let ang = 35f64.to_radians();
    let left = rot(dir, ang);
    let right = rot(dir, -ang);
    let up = (dir * 30f64.to_radians().cos() + DVec3::Z * 30f64.to_radians().sin()).normalize();
    let probe = |d: DVec3| -> f64 {
        let b = e.pos + d * l;
        let mut t = 2.0;
        if let Some((tt, _)) = env.obstacle_t(e.pos, b, m) {
            t = tt;
        }
        if let Some(tt) = env.terrain_t(e.pos, b, 2.5) {
            t = t.min(tt);
        }
        t
    };
    let (tf, tl, tr, tu) = (probe(dir), probe(left), probe(right), probe(up));
    let mut a = DVec3::ZERO;
    if tf <= 1.0 {
        let urg = (1.0 - tf).clamp(0.0, 1.0) + 0.2;
        let dirc = if tu > 1.0 && tl <= 1.0 && tr <= 1.0 {
            up
        } else if tl >= tr {
            left
        } else {
            right
        };
        a += dirc * amax * 1.6 * urg - dir * amax * 0.5 * urg * urg;
    } else {
        if tl <= 1.0 {
            a += right * amax * 0.8 * (1.0 - tl);
        }
        if tr <= 1.0 {
            a += left * amax * 0.8 * (1.0 - tr);
        }
        if tu <= 1.0 {
            a -= DVec3::Z * amax * 0.5 * (1.0 - tu);
        }
    }
    // Near-field repulsion.
    for (i, o) in env.obs.items.iter().enumerate() {
        let fd = footprint_dist(o, e.pos.x, e.pos.y);
        if fd < m + 5.0 && e.pos.z <= env.obs.top(i) + m && e.pos.z >= env.base(i) - m {
            let away = DVec3::new(e.pos.x - o.x, e.pos.y - o.y, 0.0).normalize_or_zero();
            a += away * amax * (1.0 - fd / (m + 5.0)).clamp(0.0, 1.0) * 1.5;
        }
    }
    let g = env.terr.height_at(e.pos.x, e.pos.y);
    if e.pos.z < g + 6.0 {
        a += DVec3::Z * amax * 1.2;
    }
    a
}
