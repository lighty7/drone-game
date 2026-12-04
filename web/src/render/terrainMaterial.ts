import * as THREE from 'three';

/** Poly Haven CC0 1k textures, see CREDITS.md. */
const BASE = `${import.meta.env.BASE_URL}textures/`;

export interface TerrainTextures {
  grass: THREE.Texture;
  dirt: THREE.Texture;
  rock: THREE.Texture;
  sand: THREE.Texture;
  grassN: THREE.Texture;
  rockN: THREE.Texture;
}

let cache: TerrainTextures | null = null;

function load(loader: THREE.TextureLoader, file: string, srgb: boolean): THREE.Texture {
  const t = loader.load(BASE + file);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

export function getTerrainTextures(): TerrainTextures {
  if (cache) return cache;
  const loader = new THREE.TextureLoader();
  cache = {
    grass: load(loader, 'leafy_grass_diff_1k.jpg', true),
    dirt: load(loader, 'brown_mud_dry_diff_1k.jpg', true),
    rock: load(loader, 'rock_face_diff_1k.jpg', true),
    sand: load(loader, 'coast_sand_01_diff_1k.jpg', true),
    grassN: load(loader, 'leafy_grass_nor_gl_1k.jpg', false),
    rockN: load(loader, 'rock_face_nor_gl_1k.jpg', false),
  };
  return cache;
}

export function setTextureAnisotropy(textures: THREE.Texture[], aniso: number): void {
  for (const t of textures) {
    if (t.anisotropy !== aniso) {
      t.anisotropy = aniso;
      t.needsUpdate = true;
    }
  }
}

export interface TerrainTuning {
  /** metres per texture tile */
  grassScale: number;
  dirtScale: number;
  rockScale: number;
  sandScale: number;
  /** slope = 1 - normal.y; rock blends in between these */
  rockLo: number;
  rockHi: number;
}

export const TERRAIN_TUNING: TerrainTuning = {
  grassScale: 4.5,
  dirtScale: 5.5,
  rockScale: 7,
  sandScale: 5,
  rockLo: 0.06,
  rockHi: 0.19,
};

const NOISE_GLSL = /* glsl */ `
float tHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float tNoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float tFbm(vec2 p){ return 0.5 * tNoise(p) + 0.3 * tNoise(p * 2.07 + 7.1) + 0.2 * tNoise(p * 4.3 + 3.7); }
`;

/**
 * Layered PBR-ish terrain: grass / dirt / rock / sand blended by slope, noise, and per-vertex
 * sand (lake shore) + town masks supplied in attribute `aSplat` (x = sand, y = town/dirt).
 * Geometry heights are untouched; this only changes shading.
 */
export function createTerrainMaterial(tuning: TerrainTuning = TERRAIN_TUNING): {
  material: THREE.MeshStandardMaterial;
  onBeforeCompile: (shader: THREE.WebGLProgramParametersWithUniforms) => void;
} {
  const tex = getTerrainTextures();
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0 });
  material.defines = { TERRAIN_FULL: 1 };

  const onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms): void => {
    shader.uniforms.uGrass = { value: tex.grass };
    shader.uniforms.uDirt = { value: tex.dirt };
    shader.uniforms.uRock = { value: tex.rock };
    shader.uniforms.uSand = { value: tex.sand };
    shader.uniforms.uGrassN = { value: tex.grassN };
    shader.uniforms.uRockN = { value: tex.rockN };
    shader.uniforms.uScales = {
      value: new THREE.Vector4(tuning.grassScale, tuning.dirtScale, tuning.rockScale, tuning.sandScale),
    };
    shader.uniforms.uRockRange = { value: new THREE.Vector2(tuning.rockLo, tuning.rockHi) };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec2 aSplat;
varying vec2 vSplat;
varying vec3 vWPos;
varying vec3 vWNrm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vSplat = aSplat;
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWNrm = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uGrass; uniform sampler2D uDirt; uniform sampler2D uRock; uniform sampler2D uSand;
uniform sampler2D uGrassN; uniform sampler2D uRockN;
uniform vec4 uScales; uniform vec2 uRockRange;
varying vec2 vSplat; varying vec3 vWPos; varying vec3 vWNrm;
${NOISE_GLSL}
vec3 tAntiTile(sampler2D t, vec2 uv){
  return mix(texture2D(t, uv).rgb, texture2D(t, uv * 0.173 + vec2(0.37, 0.11)).rgb, 0.42);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `
vec3 tN = normalize(vWNrm);
vec2 tP = vWPos.xz;
float tMacro = tFbm(tP * 0.0042);
float tMid = tNoise(tP * 0.021);
float tSlope = 1.0 - clamp(tN.y, 0.0, 1.0);
float wRock = smoothstep(uRockRange.x, uRockRange.y, tSlope + (tMid - 0.5) * 0.05);
float wSand = clamp(vSplat.x, 0.0, 1.0);
float wDirt = clamp(smoothstep(0.58, 0.78, tMacro) * 0.8 + vSplat.y, 0.0, 1.0);
#ifdef TERRAIN_FULL
  vec3 tGrass = tAntiTile(uGrass, tP / uScales.x);
  vec3 tDirt = tAntiTile(uDirt, tP / uScales.y);
  vec3 tSand = tAntiTile(uSand, tP / uScales.w);
  vec2 tUvA = vWPos.zy / uScales.z; vec2 tUvB = vWPos.xy / uScales.z; vec2 tUvC = tP / uScales.z;
  float tWx = abs(tN.x); float tWz = abs(tN.z);
  vec3 tRock = (texture2D(uRock, tUvA).rgb * tWx + texture2D(uRock, tUvB).rgb * tWz + texture2D(uRock, tUvC).rgb * tN.y * 0.6) / max(0.001, tWx + tWz + tN.y * 0.6);
  vec3 tCol = mix(tGrass, tDirt, wDirt);
#else
  vec3 tGrass = texture2D(uGrass, tP / uScales.x).rgb;
  vec3 tSand = texture2D(uSand, tP / uScales.w).rgb;
  vec3 tRock = texture2D(uRock, tP / uScales.z).rgb;
  vec3 tCol = mix(tGrass, tGrass * vec3(0.78, 0.72, 0.6), wDirt);
#endif
tCol = mix(tCol, tSand, wSand);
tCol = mix(tCol, tRock, wRock);
// Macro colour variation breaks the repetition at distance.
tCol *= mix(0.8, 1.18, tMacro) * mix(0.94, 1.06, tMid);
// Textures are quite bright; keep the terrain grounded.
diffuseColor.rgb *= tCol * 0.82;
`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
#ifdef TERRAIN_FULL
{
  vec3 tNg = texture2D(uGrassN, tP / uScales.x).xyz * 2.0 - 1.0;
  vec3 tNr = texture2D(uRockN, tUvC).xyz * 2.0 - 1.0;
  vec3 tNm = mix(tNg * 0.55, tNr * 0.9, wRock);
  tNm *= (1.0 - wSand * 0.8);
  normal = normalize(normal + mat3(viewMatrix) * vec3(tNm.x, 0.0, tNm.y));
}
#endif`,
      );
  };

  material.onBeforeCompile = onBeforeCompile;
  material.customProgramCacheKey = () => 'terrain-layered-v1';
  return { material, onBeforeCompile };
}
