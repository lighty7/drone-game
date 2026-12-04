import * as THREE from 'three';

type Shader = THREE.WebGLProgramParametersWithUniforms;
export type OnBeforeCompile = (shader: Shader) => void;

export interface MatBundle {
  material: THREE.MeshStandardMaterial;
  onBeforeCompile: OnBeforeCompile;
}

/** Shared animated uniforms, advanced once per frame by the scene. */
export const windUniforms = {
  uWindTime: { value: 0 },
  uWindAmp: { value: 0.05 },
};
export const buildingUniforms = {
  uWindows: { value: 0 },
};

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), sx), l(c(0, 1, 0), c(1, 1, 0), sx), sy),
    l(l(c(0, 0, 1), c(1, 0, 1), sx), l(c(0, 1, 1), c(1, 1, 1), sx), sy),
    sz,
  );
}

/**
 * Multi-tier conifer canopy in a unit volume: y in [-0.5, 0.5], radius <= 1.
 * Scaled per instance by (canopyRadius, canopyHeight, canopyRadius) so it never exceeds the
 * obstacle's collision extents.
 */
export function createConiferCanopyGeometry(): THREE.BufferGeometry {
  const tiers = [
    { b: 0.0, t: 0.4, r: 1.0 },
    { b: 0.17, t: 0.57, r: 0.84 },
    { b: 0.34, t: 0.72, r: 0.68 },
    { b: 0.52, t: 0.86, r: 0.5 },
    { b: 0.7, t: 1.0, r: 0.32 },
  ];
  const sides = 10;
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  tiers.forEach((tier, ti) => {
    const ring: THREE.Vector3[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + ti * 0.37;
      const jr = 0.8 + 0.2 * hash3(s, ti, 3.1); // irregular branch lengths, always <= tier radius
      const droop = (s % 2 === 0 ? 0.0 : 0.045) * (1 - ti * 0.12);
      ring.push(new THREE.Vector3(Math.cos(a) * tier.r * jr, tier.b + droop - 0.5, Math.sin(a) * tier.r * jr));
    }
    const apex = new THREE.Vector3(0, tier.t - 0.5, 0);
    const shadeBase = 0.62 + 0.38 * tier.b;
    for (let s = 0; s < sides; s++) {
      const p0 = ring[s];
      const p1 = ring[(s + 1) % sides];
      pos.push(apex.x, apex.y, apex.z, p1.x, p1.y, p1.z, p0.x, p0.y, p0.z);
      for (let v = 0; v < 3; v++) {
        const k = v === 0 ? shadeBase + 0.18 : shadeBase * (0.9 + 0.1 * hash3(s, ti, v));
        c.setRGB(k, k, k);
        col.push(c.r, c.g, c.b);
      }
      // underside disc (dark) so tiers read as layered from below
      pos.push(0, tier.b - 0.5, 0, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      for (let v = 0; v < 3; v++) col.push(0.35, 0.35, 0.35);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function createTrunkGeometry(): THREE.BufferGeometry {
  // Unit trunk: y in [-0.5, 0.5], slight taper (wider at the base).
  return new THREE.CylinderGeometry(0.85, 1.2, 1, 8, 3);
}

/** Noise-displaced rock in a unit volume: radius <= 1, y in [-0.5, 0.5] with a flattish base. */
export function createRockGeometry(): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, 3);
  const posAttr = ico.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  let maxR = 0.0001;
  let maxY = 0.0001;
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i).normalize();
    const n = valueNoise3(v.x * 1.6 + 5, v.y * 1.6 + 5, v.z * 1.6 + 5) * 0.65 +
      valueNoise3(v.x * 3.7, v.y * 3.7, v.z * 3.7) * 0.3;
    const r = 0.7 + 0.45 * n;
    let x = v.x * r;
    let y = v.y * r * 0.7;
    const z = v.z * r;
    if (y < -0.34) y = -0.34 - (-0.34 - y) * 0.15; // flatten the buried base
    posAttr.setXYZ(i, x, y, z);
    maxR = Math.max(maxR, Math.hypot(x, z));
    maxY = Math.max(maxY, Math.abs(y));
    x = 0;
  }
  const sxz = Math.min(1, 1 / maxR);
  const sy = Math.min(1, 0.5 / maxY);
  const sh = 0.5; // centre the volume: base at -0.5
  let minY = Infinity;
  for (let i = 0; i < posAttr.count; i++) {
    posAttr.setXYZ(i, posAttr.getX(i) * sxz, posAttr.getY(i) * sy, posAttr.getZ(i) * sxz);
    minY = Math.min(minY, posAttr.getY(i));
  }
  // Shift so the lowest point sits at -0.5, then rescale to fit the 1.0 height window.
  let top = -Infinity;
  for (let i = 0; i < posAttr.count; i++) top = Math.max(top, posAttr.getY(i));
  const span = Math.max(0.0001, top - minY);
  const k = Math.min(1, 1 / span);
  for (let i = 0; i < posAttr.count; i++) {
    posAttr.setY(i, (posAttr.getY(i) - minY) * k - sh);
  }
  ico.computeVertexNormals();
  // Per-triangle box projection UVs (geometry is non-indexed).
  const uv = new Float32Array(posAttr.count * 2);
  const nrm = ico.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i += 3) {
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    const nz = Math.abs(nrm.getZ(i));
    for (let j = 0; j < 3; j++) {
      const x = posAttr.getX(i + j);
      const y = posAttr.getY(i + j);
      const z = posAttr.getZ(i + j);
      let u = x;
      let w = z;
      if (nx >= ny && nx >= nz) {
        u = z;
        w = y;
      } else if (nz >= ny) {
        u = x;
        w = y;
      }
      uv[(i + j) * 2] = u * 0.7;
      uv[(i + j) * 2 + 1] = w * 0.7;
    }
  }
  ico.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return ico;
}

const WIND_VERT = /* glsl */ `
#ifdef USE_INSTANCING
  float wPh = instanceMatrix[3].x * 0.07 + instanceMatrix[3].z * 0.05;
#else
  float wPh = 0.0;
#endif
float wH = clamp(position.y + 0.5, 0.0, 1.0);
float wAmt = wH * wH * uWindAmp;
transformed.x += (sin(uWindTime * 1.7 + wPh) + 0.5 * sin(uWindTime * 3.1 + wPh * 1.7)) * wAmt;
transformed.z += cos(uWindTime * 1.3 + wPh * 1.3) * wAmt * 0.7;
`;

export function createCanopyMaterial(wind: boolean): MatBundle {
  const material = new THREE.MeshStandardMaterial({
    color: 0x2f5a33,
    roughness: 0.82,
    metalness: 0,
    vertexColors: true,
  });
  const onBeforeCompile: OnBeforeCompile = (shader) => {
    if (!wind) return;
    shader.uniforms.uWindTime = windUniforms.uWindTime;
    shader.uniforms.uWindAmp = windUniforms.uWindAmp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;\nuniform float uWindAmp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_VERT}`);
  };
  material.onBeforeCompile = onBeforeCompile;
  material.customProgramCacheKey = () => (wind ? 'canopy-wind' : 'canopy-static');
  return { material, onBeforeCompile };
}

export function createTrunkMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.95, metalness: 0 });
}

/** Procedural facade: tiled windows (dark glass), lit windows glow via uWindows (dusk/dawn). */
export function createBuildingMaterial(): MatBundle {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.08 });
  const onBeforeCompile: OnBeforeCompile = (shader) => {
    shader.uniforms.uWindows = buildingUniforms.uWindows;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vFacUv; varying float vRoof; varying float vSeed;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec3 bScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
float bHoriz = abs(normal.x) > 0.5 ? position.z * bScale.z : position.x * bScale.x;
float bUp = (position.y + 0.5) * bScale.y;
vFacUv = vec2(bHoriz / 3.4, bUp / 3.6);
vRoof = abs(normal.y) > 0.5 ? 1.0 : 0.0;
vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWindows; varying vec2 vFacUv; varying float vRoof; varying float vSeed;
float bHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 19.19); return fract(p.x * p.y); }`,
      )
      .replace(
        '#include <map_fragment>',
        `
vec2 bCell = floor(vFacUv); vec2 bF = fract(vFacUv);
float bWinX = smoothstep(0.16, 0.2, bF.x) * (1.0 - smoothstep(0.74, 0.78, bF.x));
float bWinY = smoothstep(0.3, 0.34, bF.y) * (1.0 - smoothstep(0.72, 0.76, bF.y));
float bGround = step(1.0, vFacUv.y);
float bWin = bWinX * bWinY * (1.0 - vRoof) * bGround;
float bLit = step(0.62, bHash(bCell + vSeed * 41.0)) * step(0.0, 1.0);
float bTone = 0.9 + 0.2 * bHash(bCell * 1.7 + vSeed);
diffuseColor.rgb *= mix(bTone, 1.0, vRoof);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.025, 0.04, 0.06), bWin * 0.9);
// horizontal floor band for a bit of relief
diffuseColor.rgb *= 1.0 - 0.1 * (1.0 - vRoof) * smoothstep(0.0, 0.08, bF.y) * (1.0 - smoothstep(0.08, 0.16, bF.y));
`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.14, bWin);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = mix(metalnessFactor, 0.55, bWin);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += vec3(1.0, 0.76, 0.42) * bWin * bLit * uWindows * 1.7;`,
      );
  };
  material.onBeforeCompile = onBeforeCompile;
  material.customProgramCacheKey = () => 'building-facade-v1';
  return { material, onBeforeCompile };
}
