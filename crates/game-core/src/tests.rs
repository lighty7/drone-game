use glam::{DQuat, DVec3};

use super::*;

const FLAT: &str = r#"{"world":{"terrain_max_height_m":0.0},"environment":{"wind":{"wind_vec":[0,0,0]}}}"#;

fn flat() -> GameSim {
    GameSim::new(FLAT, 1).unwrap()
}

fn run(sim: &mut GameSim, secs: f64) {
    sim.step((secs / sim.dt()).round() as u32);
}

fn tilt_deg(sim: &GameSim) -> f64 {
    let b3 = sim.state.quat * DVec3::Z;
    b3.z.clamp(-1.0, 1.0).acos().to_degrees()
}

fn lift_to(sim: &mut GameSim, z: f64) {
    sim.state.pos.z = z;
    sim.state.motor_omega = [450.0; 4];
}

#[test]
fn angle_self_levels_and_hovers() {
    let mut sim = flat();
    lift_to(&mut sim, 30.0);
    sim.state.quat = DQuat::from_rotation_x(30f64.to_radians()) * DQuat::from_rotation_y(-15f64.to_radians());
    sim.state.omega_body = DVec3::new(1.0, -0.5, 0.0);
    assert!(tilt_deg(&sim) > 25.0);
    sim.set_input(0.5, 0.0, 0.0, 0.0);
    run(&mut sim, 3.0);
    assert!(tilt_deg(&sim) < 2.0, "tilt {}", tilt_deg(&sim));
    let z0 = sim.state.pos.z;
    run(&mut sim, 5.0);
    assert!(tilt_deg(&sim) < 1.0);
    assert!(sim.state.vel.z.abs() < 0.5, "vz {}", sim.state.vel.z);
    assert!((sim.state.pos.z - z0).abs() < 2.0, "dz {}", sim.state.pos.z - z0);
    assert!(sim.state.pos.z > 10.0);
}

#[test]
fn angle_stick_sets_tilt() {
    let mut sim = flat();
    lift_to(&mut sim, 60.0);
    sim.set_input(0.5, 0.0, 1.0, 0.0);
    run(&mut sim, 1.0);
    let t = tilt_deg(&sim);
    assert!((t - 40.0).abs() < 4.0, "tilt {t}");
    assert!(sim.state.vel.x > 0.5, "pitch>0 should move forward");
    sim.set_input(0.5, 1.0, 0.0, 0.0);
    run(&mut sim, 2.0);
    assert!(sim.state.vel.y < 0.0, "roll>0 should move right (-y)");
}

#[test]
fn acro_rate_grows_with_stick() {
    let mut rates = Vec::new();
    for stick in [0.2, 0.5, 1.0] {
        let mut sim = flat();
        lift_to(&mut sim, 100.0);
        sim.set_mode(2).unwrap();
        sim.set_input(0.65, stick, 0.0, 0.0);
        run(&mut sim, 0.2);
        rates.push(sim.state.omega_body.x);
    }
    assert!(rates[0] > 0.1 && rates[0] < rates[1] && rates[1] < rates[2], "{rates:?}");
    assert!(rate_curve(0.5, &Rates::default()) > rate_curve(0.25, &Rates::default()));
    assert!(rate_curve(-1.0, &Rates::default()) < 0.0);
    // Rates configurable.
    let mut sim = flat();
    sim.set_rates(0.5, 0.0, 0.0);
    assert!((sim.rates.rc_rate - 0.5).abs() < 1e-12);
}

#[test]
fn gps_holds_position_10s() {
    // Default config includes a 2 m/s wind and rolling terrain.
    let mut sim = GameSim::new("", 7).unwrap();
    let g = sim.terrain.height_at(0.0, 0.0);
    lift_to(&mut sim, g + 20.0);
    let (x0, y0, z0) = (sim.state.pos.x, sim.state.pos.y, sim.state.pos.z);
    sim.set_mode(1).unwrap();
    sim.set_input(0.5, 0.0, 0.0, 0.0);
    let mut worst = 0.0f64;
    for _ in 0..(10.0 / 0.05) as usize {
        sim.step(25);
        let p = sim.state.pos;
        worst = worst.max((p - DVec3::new(x0, y0, z0)).length());
    }
    assert!(worst < 1.0, "drift {worst}");
}

#[test]
fn gps_brakes_then_holds() {
    let mut sim = flat();
    lift_to(&mut sim, 30.0);
    sim.set_mode(1).unwrap();
    sim.set_input(0.5, 0.0, 0.8, 0.0);
    run(&mut sim, 3.0);
    assert!(sim.state.vel.x > 3.0, "vx {}", sim.state.vel.x);
    sim.set_input(0.5, 0.0, 0.0, 0.0);
    run(&mut sim, 6.0);
    assert!(sim.state.vel.length() < 0.3, "v {}", sim.state.vel.length());
    let p0 = sim.state.pos;
    run(&mut sim, 10.0);
    assert!((sim.state.pos - p0).length() < 1.0);
}

#[test]
fn gps_climbs_and_lands_idle() {
    let mut sim = flat();
    sim.set_mode(1).unwrap();
    sim.set_input(0.9, 0.0, 0.0, 0.0);
    run(&mut sim, 4.0);
    assert!(sim.state.pos.z > 3.0, "z {}", sim.state.pos.z);
    sim.set_input(0.5, 0.0, 0.0, 0.0);
    run(&mut sim, 5.0);
    let z = sim.state.pos.z;
    run(&mut sim, 5.0);
    assert!((sim.state.pos.z - z).abs() < 0.5);
}

#[test]
fn replay_is_deterministic() {
    let mut a = GameSim::new("", 99).unwrap();
    for k in 0..40u32 {
        let f = k as f64;
        a.set_input(0.45 + 0.01 * (f % 7.0), (f * 0.7).sin() * 0.5, (f * 0.3).cos() * 0.4, (f * 0.2).sin() * 0.3);
        if k == 10 {
            a.set_mode(1).unwrap();
        }
        if k == 20 {
            a.set_payload(0.4);
            a.set_rates(0.8, 0.5, 0.2);
        }
        if k == 25 {
            a.apply_upgrades(r#"{"k_t":1.6e-5,"mass":2.2}"#).unwrap();
        }
        if k == 30 {
            a.set_mode(2).unwrap();
        }
        a.step(137);
    }
    let rec = a.recording_json();
    let sa = a.state();
    let mut b = GameSim::replay(&rec).unwrap();
    // Step in different chunk sizes: must not matter.
    for _ in 0..(40 * 137) {
        b.step(1);
    }
    let sb = b.state();
    assert_eq!(sa.len(), STATE_LEN);
    assert_eq!(sa.iter().map(|v| v.to_bits()).collect::<Vec<_>>(), sb.iter().map(|v| v.to_bits()).collect::<Vec<_>>());
    assert_eq!(rec, b.recording_json());
    assert!(sa[3] != 0.0);
}

#[test]
fn tree_crash_sets_flags() {
    let cfg = r#"{"world":{"terrain_max_height_m":0.0,"obstacles":[{"kind":"tree","x":25,"y":0,"radius":2,"height":40}]},
        "environment":{"wind":{"wind_vec":[0,0,0]}}}"#;
    let mut sim = GameSim::new(cfg, 3).unwrap();
    lift_to(&mut sim, 12.0);
    assert!(sim.state()[27] > 20.0 && sim.state()[27] < 30.0);
    sim.set_input(0.5, 0.0, 1.0, 0.0);
    run(&mut sim, 6.0);
    let s = sim.state();
    assert_eq!(s[23], 1.0, "crashed");
    assert!(s[22] > 50.0, "damage {}", s[22]);
    assert!(s[25] > 3.0, "impact {}", s[25]);
    assert!(sim.state.pos.x < 25.0, "stopped before the tree");
    run(&mut sim, 10.0);
    assert_eq!(sim.state()[24], 1.0, "grounded after falling");
    let obs: Value = serde_json::from_str(&sim.obstacles_json()).unwrap();
    assert_eq!(obs.as_array().unwrap().len(), 1);
}

#[test]
fn hard_landing_damages() {
    let mut sim = flat();
    lift_to(&mut sim, 20.0);
    sim.set_input(0.0, 0.0, 0.0, 0.0);
    run(&mut sim, 5.0);
    let s = sim.state();
    assert!(s[25] > 5.0, "impact {}", s[25]);
    assert!(s[22] > 20.0);
    assert_eq!(s[24], 1.0);
}

#[test]
fn payload_lowers_climb_rate() {
    let climb = |payload: f64| {
        let mut sim = flat();
        lift_to(&mut sim, 50.0);
        sim.set_payload(payload);
        sim.set_input(1.0, 0.0, 0.0, 0.0);
        run(&mut sim, 1.5);
        sim.state.vel.z
    };
    let (a, b) = (climb(0.0), climb(1.0));
    assert!(a > 3.0 && b < a - 2.0, "{a} {b}");
}

#[test]
fn upgrades_change_thrust() {
    let full = |upg: Option<&str>| {
        let mut sim = flat();
        lift_to(&mut sim, 50.0);
        if let Some(u) = upg {
            sim.apply_upgrades(u).unwrap();
        }
        sim.set_input(1.0, 0.0, 0.0, 0.0);
        run(&mut sim, 1.0);
        sim.state()[18]
    };
    let base = full(None);
    let up = full(Some(r#"{"k_t":2.0e-5}"#));
    assert!(up > base * 1.2, "{base} {up}");
    let mut sim = flat();
    assert!(sim.apply_upgrades(r#"{"bogus":1}"#).is_err());
    assert!(sim.apply_upgrades(r#"{"mass":-1}"#).is_err());
}

#[test]
fn terrain_grid_and_reset() {
    let mut sim = GameSim::new("", 5).unwrap();
    let g: Value = serde_json::from_str(&sim.terrain_grid_json(8)).unwrap();
    assert_eq!(g["heights"].as_array().unwrap().len(), 64);
    sim.set_input(0.7, 0.0, 0.0, 0.0);
    sim.step(100);
    sim.reset(6).unwrap();
    assert_eq!(sim.step_count(), 0);
    assert_eq!(sim.state()[0], 0.0);
    assert!(sim.recording_json().contains("\"inputs\":[]"));
}

#[test]
fn yaw_works_on_ground_in_gps_and_acro() {
    for (mode, thr) in [(1, 0.5), (2, 0.2)] {
        let mut sim = flat();
        sim.set_mode(mode).unwrap();
        sim.set_input(thr, 0.0, 0.0, 1.0);
        run(&mut sim, 2.0);
        let s = sim.state();
        assert!(s[13].abs() > 0.2 || s[7].abs() > 0.1, "mode {mode}: no yaw, wz {}", s[13]);
        assert!(s[3] < 0.5, "mode {mode}: lifted off, z {}", s[3]);
    }
}

// ------------------------------------------------------------------ combat

use crate::combat::{pn_accel, Missile, MissileParams, Target};

const WORLD: &str = r#"{"world":{"terrain_max_height_m":0.0,"obstacles":[
    {"kind":"building","x":60,"y":0,"radius":0,"height":40,"half_x":10,"half_y":10},
    {"kind":"building","x":-70,"y":40,"radius":0,"height":30,"half_x":8,"half_y":14},
    {"kind":"tree","x":20,"y":70,"radius":2,"height":25},
    {"kind":"tree","x":-30,"y":-60,"radius":3,"height":35},
    {"kind":"box","x":0,"y":-90,"radius":0,"height":12,"half_x":6,"half_y":6}]},
    "environment":{"wind":{"wind_vec":[0,0,0]}}}"#;

fn world() -> GameSim {
    GameSim::new(WORLD, 11).unwrap()
}

fn miss_distance(params: MissileParams, break_turn: bool) -> f64 {
    let dt = 0.002;
    let mut m = Missile::new(1, 1, DVec3::ZERO, DVec3::new(100.0, 0.0, 0.0), Target::Player, params);
    let mut tp = DVec3::new(500.0, 0.0, 0.0);
    let mut tv = DVec3::new(0.0, 25.0, 0.0);
    let mut best = f64::MAX;
    for _ in 0..(12.0 / dt) as usize {
        let range = (tp - m.pos).length();
        if break_turn && range < 160.0 {
            // hard break: 25 m/s^2 perpendicular to the line of sight (horizontal)
            let los = (tp - m.pos).normalize();
            let side = DVec3::new(-los.y, los.x, 0.0);
            tv += side * 25.0 * dt;
        }
        m.step(Some((tp, tv)), dt);
        tp += tv * dt;
        best = best.min((tp - m.pos).length());
        if (tp - m.pos).length() > best + 30.0 {
            break;
        }
    }
    best
}

#[test]
fn pn_intercepts_constant_velocity_target() {
    let mut p = MissileParams::player();
    p.fuse = 4.0;
    let d = miss_distance(p, false);
    assert!(d < 4.0, "miss {d}");
    let a = pn_accel(DVec3::ZERO, DVec3::X * 100.0, DVec3::new(100.0, 0.0, 0.0), DVec3::ZERO, 3.5, 1e3);
    assert!(a.length() < 1e-9, "no rotation, no accel");
}

#[test]
fn break_turn_dodges_missile() {
    let straight = miss_distance(MissileParams::enemy(), false);
    let broke = miss_distance(MissileParams::enemy(), true);
    assert!(straight < 3.5, "unmanoeuvring target must be hit: {straight}");
    assert!(broke > 5.0, "break turn should dodge: {broke}");
}

#[test]
fn enemies_never_enter_obstacles_60s() {
    let mut sim = world();
    lift_to(&mut sim, 20.0);
    sim.set_mode(1).unwrap();
    sim.spawn_enemies(
        r#"[{"type":"hunter","x":120,"y":10,"z":20,"difficulty":2},{"type":"hunter","x":-100,"y":-30,"z":15,"difficulty":1},
            {"type":"courier","x":40,"y":60,"z":10,"difficulty":0},{"type":"hunter","x":0,"y":-120,"z":20,"difficulty":0}]"#,
    )
    .unwrap();
    let mut moved = 0.0f64;
    for k in 0..(60.0 / 0.002) as usize {
        if k % 500 == 0 {
            let f = k as f64 / 500.0;
            sim.set_input(0.5, 0.0, (f * 0.9).sin() * 0.6, (f * 0.5).cos() * 0.5);
        }
        sim.step(1);
        for e in &sim.combat.enemies {
            moved = moved.max(e.pos.length());
            for (i, o) in sim.obstacles.items.iter().enumerate() {
                let top = sim.obstacles.top(i);
                let inside = footprint_dist(o, e.pos.x, e.pos.y) <= 0.0 && e.pos.z <= top && e.pos.z >= top - o.height;
                assert!(!inside, "enemy {} inside obstacle {i} at {:?} (k={k})", e.id, e.pos);
            }
        }
    }
    assert!(moved > 20.0, "enemies should have moved: {moved}");
}

#[test]
fn building_blocks_los() {
    let sim = world();
    let env = combat::Env { obs: &sim.obstacles, terr: &sim.terrain, size: 1000.0 };
    assert!(!env.los(DVec3::new(30.0, 0.0, 10.0), DVec3::new(100.0, 0.0, 10.0)), "building at x=60 blocks");
    assert!(env.los(DVec3::new(30.0, 0.0, 60.0), DVec3::new(100.0, 0.0, 60.0)), "over the roof is clear");
    assert!(env.los(DVec3::new(30.0, 30.0, 10.0), DVec3::new(100.0, 30.0, 10.0)));
}

#[test]
fn projectile_stops_at_obstacle() {
    let mut sim = world();
    sim.state.pos = DVec3::new(30.0, 0.0, 10.0);
    sim.spawn_enemies(r#"[{"type":"hunter","x":110,"y":0,"z":10,"difficulty":0}]"#).unwrap();
    sim.combat.enemies[0].wp = sim.combat.enemies[0].pos;
    sim.fire_gun(1.0, 0.0, 0.0);
    sim.step(600);
    assert!(sim.combat.bullets.is_empty());
    assert_eq!(sim.combat.enemies[0].hp, 100.0, "shielded by the building");
    let ev: Value = serde_json::from_str(&sim.drain_events_json()).unwrap();
    let imp = ev.as_array().unwrap().iter().find(|e| e["t"] == "impact").expect("impact event");
    assert_eq!(imp["k"], 0);
    assert!(imp["x"].as_f64().unwrap() < 55.0, "stopped at the wall: {imp}");
    // Clear shot at a stationary enemy does hit.
    let mut sim = flat();
    sim.state.pos = DVec3::new(0.0, 0.0, 10.0);
    sim.spawn_enemies(r#"[{"type":"hunter","x":60,"y":0,"z":10,"difficulty":0}]"#).unwrap();
    sim.combat.enemies[0].wp = sim.combat.enemies[0].pos;
    sim.fire_gun(1.0, 0.0, 0.0);
    sim.step(300);
    assert!(sim.combat.enemies[0].hp < 100.0, "hit expected");
}

#[test]
fn replay_deterministic_with_combat() {
    let mut a = world();
    a.set_mode(1).unwrap();
    a.set_input(0.6, 0.0, 0.0, 0.0);
    a.spawn_enemies(r#"[{"type":"hunter","x":100,"y":50,"z":30,"difficulty":2},{"type":"courier","x":-60,"y":-40,"z":20,"difficulty":1}]"#).unwrap();
    for k in 0..60u32 {
        let f = k as f64;
        a.set_input(0.55, 0.0, (f * 0.3).sin() * 0.4, (f * 0.2).cos() * 0.3);
        a.set_aim((f * 0.1).cos(), (f * 0.1).sin(), 0.1);
        if k % 3 == 0 {
            a.fire_gun((f * 0.1).cos(), (f * 0.1).sin(), 0.1);
        }
        if k == 20 || k == 40 {
            a.fire_missile(1.0, 0.0, 0.1);
        }
        if k == 30 {
            a.fire_flare();
        }
        a.step(97);
    }
    let rec = a.recording_json();
    let mut b = GameSim::replay(&rec).unwrap();
    for _ in 0..(60 * 97) {
        b.step(1);
    }
    let bits = |v: Vec<f64>| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
    assert_eq!(bits(a.state()), bits(b.state()));
    assert_eq!(bits(a.entities()), bits(b.entities()));
    assert_eq!(rec, b.recording_json());
    assert!(!a.entities().is_empty());
}

#[test]
fn border_pushes_back() {
    let mut sim = flat();
    lift_to(&mut sim, 30.0);
    sim.state.pos.x = 450.0;
    sim.state.vel.x = 15.0;
    sim.set_input(0.5, 0.0, 1.0, 0.0); // keep pitching forward (+x)
    let mut maxx = 0.0f64;
    run(&mut sim, 20.0);
    maxx = maxx.max(sim.state.pos.x);
    assert!(maxx <= 500.0 + 1e-9, "never beyond hard limit: {maxx}");
    assert!(sim.outside_border() || sim.state.pos.x > 440.0);
    sim.set_input(0.5, 0.0, 0.0, 0.0);
    run(&mut sim, 30.0);
    assert!(sim.state.pos.x < 470.0, "pushed back: {}", sim.state.pos.x);
}
