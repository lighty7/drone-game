import * as THREE from 'three';

// Proper rotation R_x(-90 deg): maps Sim Z-up (x, y, z) -> Three Y-up (x, z, -y)
const R_SIM_TO_THREE = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  -Math.PI / 2,
);
const R_SIM_TO_THREE_INV = R_SIM_TO_THREE.clone().invert();

// Maps Three-local drone/camera (+X right, +Y up, -Z forward) to Sim body (+X fwd, +Y left, +Z up) inside Three space
const Q_MESH_BASE = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 1, 0),
  -Math.PI / 2,
);

const _tmpQ = new THREE.Quaternion();
const _tmpForward = new THREE.Vector3();

export function simPosToThree(x: number, y: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
  return target.set(x, z, -y);
}

/**
 * Convert a Sim Z-up quaternion (qw, qx, qy, qz) into a Three.js quaternion
 * for an object whose local axes are (+X right, +Y up, -Z forward).
 */
export function simQuatToThreeMesh(
  qw: number,
  qx: number,
  qy: number,
  qz: number,
  target = new THREE.Quaternion(),
): THREE.Quaternion {
  _tmpQ.set(qx, qy, qz, qw).normalize();
  return target
    .copy(R_SIM_TO_THREE)
    .multiply(_tmpQ)
    .multiply(R_SIM_TO_THREE_INV)
    .multiply(Q_MESH_BASE);
}

/**
 * Extract compass heading (0=North/+Y_sim, 90=East/+X_sim), pitchDeg (+nose up),
 * and rollDeg (+right bank) from a Sim Z-up quaternion (qw, qx, qy, qz).
 */
export function simQuatToAttitude(qw: number, qx: number, qy: number, qz: number): {
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
} {
  // Body +X (forward) in Sim world
  const fx = 1 - 2 * (qy * qy + qz * qz);
  const fy = 2 * (qx * qy + qw * qz);
  const fz = 2 * (qx * qz - qw * qy);

  // Body +Y (left) Z component in Sim world
  const lz = 2 * (qy * qz + qw * qx);

  // Body +Z (up) Z component in Sim world
  const uz = 1 - 2 * (qx * qx + qy * qy);

  // Compass heading: 0 deg = +Y_sim (North), 90 deg = +X_sim (East)
  let headingDeg = (Math.atan2(fx, fy) * 180) / Math.PI;
  if (headingDeg < 0) headingDeg += 360;

  // Pitch: nose above horizontal (+fz)
  const horizLen = Math.hypot(fx, fy);
  const pitchDeg = (Math.atan2(fz, horizLen) * 180) / Math.PI;

  // Roll: positive bank = right wing down (+lz when left lifts)
  const rollDeg = (Math.atan2(lz, uz) * 180) / Math.PI;

  return { headingDeg, pitchDeg, rollDeg };
}

export function simForwardThree(
  qw: number,
  qx: number,
  qy: number,
  qz: number,
  target = _tmpForward,
): THREE.Vector3 {
  const qMesh = simQuatToThreeMesh(qw, qx, qy, qz);
  return target.set(0, 0, -1).applyQuaternion(qMesh).normalize();
}
