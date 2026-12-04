import * as THREE from 'three';

export const waterUniforms = {
  uWTime: { value: 0 },
};

let normalTex: THREE.CanvasTexture | null = null;

/** Tileable procedural ripple normal map (sum of integer-frequency sines, analytic normals). */
function getWaterNormalMap(): THREE.Texture {
  if (normalTex) return normalTex;
  const N = 256;
  const canvas = document.createElement('canvas');
  canvas.width = N;
  canvas.height = N;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(N, N);
    const waves = [
      { fx: 3, fy: 1, a: 1.0, ph: 0.3 },
      { fx: -2, fy: 5, a: 0.8, ph: 1.7 },
      { fx: 7, fy: -4, a: 0.5, ph: 4.1 },
      { fx: 5, fy: 9, a: 0.35, ph: 2.2 },
      { fx: -11, fy: 6, a: 0.25, ph: 5.3 },
      { fx: 14, fy: 13, a: 0.15, ph: 0.9 },
    ];
    const tau = Math.PI * 2;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let dx = 0;
        let dy = 0;
        for (const w of waves) {
          const c = Math.cos(tau * ((w.fx * x + w.fy * y) / N) + w.ph) * w.a;
          dx += c * w.fx;
          dy += c * w.fy;
        }
        const s = 0.045;
        let nx = -dx * s;
        let ny = -dy * s;
        const nz = 1;
        const l = Math.hypot(nx, ny, nz);
        nx /= l;
        ny /= l;
        const i = (y * N + x) * 4;
        img.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
        img.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        img.data[i + 2] = Math.round(((nz / l) * 0.5 + 0.5) * 255);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  normalTex = t;
  return t;
}

/**
 * Lake water: PBR (Fresnel reflection of the sky environment map via the standard material),
 * two scrolling ripple normal layers, depth-ish tint from lake centre to shore.
 */
export function createWaterMaterial(centerX: number, centerZ: number, radius: number): {
  material: THREE.MeshStandardMaterial;
  onBeforeCompile: (shader: THREE.WebGLProgramParametersWithUniforms) => void;
} {
  const material = new THREE.MeshStandardMaterial({
    color: 0x1b5e7a,
    roughness: 0.05,
    metalness: 0.0,
    transparent: true,
    opacity: 0.9,
    envMapIntensity: 1.6,
  });
  const nm = getWaterNormalMap();
  const onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms): void => {
    shader.uniforms.uWTime = waterUniforms.uWTime;
    shader.uniforms.uWaterN = { value: nm };
    shader.uniforms.uLake = { value: new THREE.Vector3(centerX, centerZ, radius) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWWPos;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uWaterN; uniform float uWTime; uniform vec3 uLake; varying vec3 vWWPos;`,
      )
      .replace(
        '#include <map_fragment>',
        `
float wD = clamp(length(vWWPos.xz - uLake.xy) / max(1.0, uLake.z), 0.0, 1.0);
vec3 wDeep = vec3(0.012, 0.075, 0.115);
vec3 wShallow = vec3(0.055, 0.2, 0.2);
diffuseColor.rgb = mix(wDeep, wShallow, smoothstep(0.45, 1.0, wD));
diffuseColor.a = mix(0.94, 0.55, smoothstep(0.72, 1.0, wD));`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec2 wUv = vWWPos.xz;
  vec3 wN1 = texture2D(uWaterN, wUv * 0.043 + uWTime * vec2(0.021, 0.013)).xyz * 2.0 - 1.0;
  vec3 wN2 = texture2D(uWaterN, wUv * 0.117 - uWTime * vec2(0.017, -0.023)).xyz * 2.0 - 1.0;
  vec2 wN = (wN1.xy + wN2.xy) * 0.5;
  normal = normalize(normal + mat3(viewMatrix) * vec3(wN.x, 0.0, wN.y) * 0.9);
}`,
      );
  };
  material.onBeforeCompile = onBeforeCompile;
  material.customProgramCacheKey = () => 'water-v1';
  return { material, onBeforeCompile };
}
