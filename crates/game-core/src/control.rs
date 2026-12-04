//! Pilot-facing flight controllers: Angle, GPS-assist and Acro.
//!
//! Frames: world is Z up; body is x forward, y left, z up (the frame used by `sim-core`).
//! Stick conventions: `roll > 0` rolls right, `pitch > 0` pitches nose down (moves forward),
//! `yaw > 0` yaws clockwise seen from above (turn right), `throttle` is 0..1.

use std::f64::consts::PI;

use glam::{DMat3, DQuat, DVec3};
use sim_core::config::SimConfig;
use sim_core::controller::mix_x_quad;
use sim_core::physics::SimState;

pub const DEG: f64 = PI / 180.0;

/// Pilot stick input.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Input {
    pub throttle: f64,
    pub roll: f64,
    pub pitch: f64,
    pub yaw: f64,
}

impl Default for Input {
    fn default() -> Self {
        Self { throttle: 0.0, roll: 0.0, pitch: 0.0, yaw: 0.0 }
    }
}

impl Input {
    pub fn sanitized(self) -> Self {
        let f = |v: f64, lo: f64, hi: f64| if v.is_finite() { v.clamp(lo, hi) } else { 0.0 };
        Self {
            throttle: f(self.throttle, 0.0, 1.0),
            roll: f(self.roll, -1.0, 1.0),
            pitch: f(self.pitch, -1.0, 1.0),
            yaw: f(self.yaw, -1.0, 1.0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Angle = 0,
    GpsAssist = 1,
    Acro = 2,
}

impl Mode {
    pub fn from_index(i: i64) -> Option<Mode> {
        match i {
            0 => Some(Mode::Angle),
            1 => Some(Mode::GpsAssist),
            2 => Some(Mode::Acro),
            _ => None,
        }
    }
}

/// Betaflight-style rate profile (shared by all three axes).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rates {
    /// Centre sensitivity: `rc_rate * 200` deg/s at full stick before super rate.
    pub rc_rate: f64,
    /// Extra gain towards full stick, 0..0.95.
    pub super_rate: f64,
    /// 0 = linear, 1 = fully cubic-ish centre softening.
    pub expo: f64,
}

impl Default for Rates {
    fn default() -> Self {
        Self { rc_rate: 1.0, super_rate: 0.6, expo: 0.3 }
    }
}

/// Stick -> body rate in rad/s using `rate = c*x + (1-c)*|x|^k*x` (c = 1 - expo, k = 3),
/// then Betaflight rc_rate / super_rate scaling.
pub fn rate_curve(x: f64, r: &Rates) -> f64 {
    let x = x.clamp(-1.0, 1.0);
    let c = (1.0 - r.expo).clamp(0.0, 1.0);
    let xe = c * x + (1.0 - c) * x.abs().powi(3) * x;
    let sup = (1.0 - xe.abs() * r.super_rate.clamp(0.0, 0.95)).max(0.05);
    200.0 * r.rc_rate.max(0.0) * xe / sup * DEG
}

const ANGLE_MAX_TILT: f64 = 40.0 * DEG;
const GPS_MAX_TILT: f64 = 35.0 * DEG;
const YAW_RATE_MAX: f64 = 160.0 * DEG;
const ATT_KP: DVec3 = DVec3::new(10.0, 10.0, 4.0);
const ATT_RATE_LIMIT: f64 = 10.0;
const RATE_KP: DVec3 = DVec3::new(16.0, 16.0, 8.0);
const RATE_KI: DVec3 = DVec3::new(10.0, 10.0, 5.0);
const VEL_KP: DVec3 = DVec3::new(3.0, 3.0, 5.0);
const VEL_KI: DVec3 = DVec3::new(1.0, 1.0, 2.0);
const POS_KP: f64 = 1.0;
const ALT_KP: f64 = 1.5;
const DEADBAND: f64 = 0.05;

/// Everything the controller needs to know about the world this step.
pub struct Ctx<'a> {
    pub state: &'a SimState,
    pub cfg: &'a SimConfig,
    pub g: f64,
    pub rho: f64,
    pub dt: f64,
    pub ground_z: f64,
}

#[derive(Debug, Clone)]
pub struct Controller {
    rate_int: DVec3,
    vel_int: DVec3,
    hold_xy: Option<(f64, f64)>,
    hold_z: Option<f64>,
    heading: DVec3,
}

impl Default for Controller {
    fn default() -> Self {
        Self::new()
    }
}

fn deadband(x: f64) -> f64 {
    if x.abs() < DEADBAND {
        0.0
    } else {
        x.signum() * (x.abs() - DEADBAND) / (1.0 - DEADBAND)
    }
}

impl Controller {
    pub fn new() -> Self {
        Self {
            rate_int: DVec3::ZERO,
            vel_int: DVec3::ZERO,
            hold_xy: None,
            hold_z: None,
            heading: DVec3::X,
        }
    }

    /// Drops integrators and position/altitude latches (call on mode change).
    pub fn reset(&mut self) {
        self.rate_int = DVec3::ZERO;
        self.vel_int = DVec3::ZERO;
        self.hold_xy = None;
        self.hold_z = None;
    }

    /// Computes motor speed commands `[w1..w4]` in rad/s.
    pub fn compute(&mut self, ctx: &Ctx, input: Input, mode: Mode, rates: &Rates) -> [f64; 4] {
        let s = ctx.state;
        let cfg = ctx.cfg;
        let dt = ctx.dt;
        let g = ctx.g;
        let total_mass = (cfg.drone.mass + cfg.drone.payload.payload_mass).max(1e-3);
        let weight = total_mass * g;
        let rho_ratio = (ctx.rho / cfg.drone.rotor.rho_ref.max(1e-6)).max(0.05);
        let t_max = 4.0 * cfg.drone.rotor.k_t * rho_ratio * cfg.drone.rotor.omega_max.powi(2);
        let agl = s.pos.z - ctx.ground_z;

        let b1 = s.quat * DVec3::X;
        let b3_cur = s.quat * DVec3::Z;
        let hz = DVec3::new(b1.x, b1.y, 0.0);
        if hz.length_squared() > 1e-6 {
            self.heading = hz.normalize();
        }
        let c1 = self.heading;
        let left = DVec3::new(-c1.y, c1.x, 0.0);

        let mut thrust_des;
        let mut b3_des = DVec3::Z;
        let mut rate_sp: Option<DVec3> = None; // acro: direct body-rate setpoint
        let mut yaw_rate_sp = 0.0;

        match mode {
            Mode::Angle => {
                let sx = expo(input.pitch, 0.3);
                let sy = expo(input.roll, 0.3);
                let mag = sx.hypot(sy);
                let k = if mag > 1.0 { 1.0 / mag } else { 1.0 };
                let (fx, fy) = (sx * k, sy * k);
                let alpha = (fx.hypot(fy)) * ANGLE_MAX_TILT;
                if alpha > 1e-9 {
                    let dir = (c1 * fx - left * fy).normalize();
                    b3_des = (DVec3::Z * alpha.cos() + dir * alpha.sin()).normalize();
                }
                yaw_rate_sp = -expo(input.yaw, 0.3) * YAW_RATE_MAX;
                // Mid-stick = hover (for the current total mass), expo around centre.
                let x = (input.throttle.clamp(0.0, 1.0) - 0.5) * 2.0;
                let xe = expo(x, 0.35);
                let t_top = 0.95 * t_max;
                let base = if xe >= 0.0 {
                    weight + xe * (t_top - weight).max(0.0)
                } else {
                    weight * (1.0 + xe)
                };
                thrust_des = base / b3_cur.z.max(0.5);
            }
            Mode::GpsAssist => {
                let sx = deadband(input.pitch);
                let sy = deadband(input.roll);
                let vmax = cfg.controller.max_horiz_speed.clamp(2.0, 10.0);
                let v_h = DVec3::new(s.vel.x, s.vel.y, 0.0);
                let centered_xy = sx == 0.0 && sy == 0.0;
                let mut vel_sp = DVec3::ZERO;
                if centered_xy {
                    if self.hold_xy.is_none() && v_h.length() < 0.5 {
                        self.hold_xy = Some((s.pos.x, s.pos.y));
                    }
                    if let Some((hx, hy)) = self.hold_xy {
                        let e = DVec3::new(hx - s.pos.x, hy - s.pos.y, 0.0) * POS_KP;
                        vel_sp = clamp_len(e, 0.5 * vmax);
                    }
                } else {
                    self.hold_xy = None;
                    vel_sp = clamp_len(c1 * (sx * vmax) - left * (sy * vmax), vmax);
                }
                let sz = deadband((input.throttle - 0.5) * 2.0);
                if sz == 0.0 {
                    if self.hold_z.is_none() && s.vel.z.abs() < 0.4 {
                        self.hold_z = Some(s.pos.z);
                    }
                    if let Some(hz) = self.hold_z {
                        vel_sp.z = (ALT_KP * (hz - s.pos.z)).clamp(-2.0, 2.0);
                    }
                } else {
                    self.hold_z = None;
                    vel_sp.z = if sz > 0.0 {
                        sz * cfg.controller.max_ascent_speed.abs().max(1.0)
                    } else {
                        sz * 2.5
                    };
                }
                yaw_rate_sp = -expo(input.yaw, 0.3) * YAW_RATE_MAX;

                let ev = vel_sp - s.vel;
                self.vel_int = (self.vel_int + ev * dt).clamp(DVec3::splat(-4.0), DVec3::splat(4.0));
                let acc = VEL_KP * ev + VEL_KI * self.vel_int;
                let mut f_des = acc + DVec3::new(0.0, 0.0, g);
                f_des.z = f_des.z.max(0.2 * g);
                let f_h = f_des.x.hypot(f_des.y);
                let max_h = f_des.z * GPS_MAX_TILT.tan();
                if f_h > max_h && f_h > 1e-9 {
                    f_des.x *= max_h / f_h;
                    f_des.y *= max_h / f_h;
                }
                b3_des = f_des.normalize();
                thrust_des = total_mass * f_des.dot(b3_cur);
                // Sitting on the ground with altitude hold latched there: stay idle.
                if self.hold_z.is_some() && agl < 0.15 && sz == 0.0 {
                    thrust_des = 0.0;
                    self.vel_int = DVec3::ZERO;
                }
            }
            Mode::Acro => {
                rate_sp = Some(DVec3::new(
                    rate_curve(input.roll, rates),
                    rate_curve(input.pitch, rates),
                    -rate_curve(input.yaw, rates),
                ));
                let t = input.throttle.clamp(0.0, 1.0);
                thrust_des = t_max * t * t;
            }
        }
        thrust_des = thrust_des.clamp(0.0, t_max);

        // On the ground with less than hover thrust: no attitude/rate authority (avoids ground jitter).
        let idle = agl < 0.15 && thrust_des < 0.9 * weight;
        if idle {
            self.rate_int = DVec3::ZERO;
            // Keep a little yaw authority on the ground so the pilot can turn before take-off.
            // Limited so the motor differential cannot lift the drone off by itself.
            let yaw_target = match rate_sp {
                Some(r) => r.z,
                None => yaw_rate_sp,
            };
            let tau_z = if yaw_target.abs() > 1e-6 {
                let izz = cfg.drone.inertia_diag[2].max(1e-6);
                let kq_over_kt = cfg.drone.rotor.k_q / cfg.drone.rotor.k_t.max(1e-12);
                let max_tau = 0.3 * weight * 4.0 * kq_over_kt;
                (izz * RATE_KP.z * (yaw_target - s.omega_body.z)).clamp(-max_tau, max_tau)
            } else {
                0.0
            };
            return mix_x_quad(thrust_des, DVec3::new(0.0, 0.0, tau_z), ctx.rho, cfg);
        }

        let omega_sp = match rate_sp {
            Some(r) => r,
            None => {
                let b2 = b3_des.cross(c1);
                let b2 = if b2.length_squared() < 1e-8 { DVec3::Y } else { b2.normalize() };
                let b1d = b2.cross(b3_des).normalize();
                let q_des = DQuat::from_mat3(&DMat3::from_cols(b1d, b2, b3_des)).normalize();
                let mut q_err = s.quat.conjugate() * q_des;
                if q_err.w < 0.0 {
                    q_err = DQuat::from_xyzw(-q_err.x, -q_err.y, -q_err.z, -q_err.w);
                }
                let att_err = 2.0 * DVec3::new(q_err.x, q_err.y, q_err.z);
                let mut w = ATT_KP * att_err;
                w = w.clamp(DVec3::splat(-ATT_RATE_LIMIT), DVec3::splat(ATT_RATE_LIMIT));
                w.z = yaw_rate_sp;
                w
            }
        };

        let err = omega_sp - s.omega_body;
        self.rate_int = (self.rate_int + err * dt).clamp(DVec3::splat(-1.0), DVec3::splat(1.0));
        let inertia = DVec3::from_array(cfg.drone.inertia_diag).max(DVec3::splat(1e-6));
        let tau = inertia * (RATE_KP * err + RATE_KI * self.rate_int)
            + s.omega_body.cross(inertia * s.omega_body);
        mix_x_quad(thrust_des, tau, ctx.rho, cfg)
    }
}

/// Blend of linear and cubic response: `(1-e)*x + e*x^3`.
fn expo(x: f64, e: f64) -> f64 {
    let x = x.clamp(-1.0, 1.0);
    (1.0 - e) * x + e * x * x * x
}

fn clamp_len(v: DVec3, max: f64) -> DVec3 {
    let l = v.length();
    if l > max && l > 1e-12 {
        v * (max / l)
    } else {
        v
    }
}
