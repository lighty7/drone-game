# Realistic graphics plan (Phase 7, after flight + world work)

Source: research summary written from prior knowledge, not live-verified. Check API versions and licences on the linked pages before relying on them.

## Renderer and light
- `WebGLRenderer({antialias:false, powerPreference:'high-performance'})`, sRGB output, `AgXToneMapping` or `ACESFilmicToneMapping` (exposure 0.6-1.0), PBR `MeshStandardMaterial`.
- One sun `DirectionalLight` (~3) + environment light from a CC0 HDRI (Poly Haven, 1k-2k) via `PMREMGenerator`.
- `Sky.js` atmospheric scattering driven by a time-of-day angle; sync sun light and environment.
- Shadows: `CSM.js` (3-4 cascades, maxFar 300-500 m, 2048 maps), tuned `bias`/`normalBias`.

## Terrain
- Heightmap mesh from the engine's `terrain_grid` (incl. editor features); chunked tiles with LOD rings.
- 3-4 PBR layers (grass, dirt, rock, sand; CC0 from Poly Haven / ambientCG) blended by splat + slope + height, triplanar on slopes, detail texture 8-16x, macro noise, anisotropy 8-16.
- `FogExp2` coloured from the sky horizon, plus height fog.
- Option later: real elevation from Terrarium/SRTM tiles baked offline (check attribution).

## Vegetation and props
- CC0 models: Quaternius, Kenney, Poly Haven. Optimise with gltf-transform (Draco/meshopt, KTX2).
- Trees: InstancedMesh per species, 2-3 LODs + billboard far impostors, per-chunk culling (or `BatchedMesh`). Wind sway in the vertex shader. Instanced grass blades near the camera. Instances must match the engine's obstacle collision data (same positions and radii).

## Water
- `Water.js` for lakes (reflection RT at 512, sky + terrain layers only), or a cheap custom Fresnel + normal-map shader with shoreline foam.

## Post-processing (pmndrs `postprocessing`)
- N8AO ambient occlusion, bloom (high threshold), vignette, SMAA, optional depth of field and speed-driven radial blur.
- FPV look: fisheye/barrel distortion effect, FOV 100-120, camera uptilt 20-45 deg, mild chromatic aberration, noise, signal-glitch when range is lost; OSD as an HTML overlay.

## Budget
- Pixel ratio capped at 1.5 with dynamic resolution scaling; target < 300-500 draw calls and < 2-3 M triangles on desktop; < 100-200 calls on weak GPUs. Merge static buildings, shared materials/atlases, KTX2 textures, `matrixAutoUpdate=false` for statics. Add quality presets (Low / Medium / High).

## Licences
- CC0: Poly Haven, ambientCG, most Quaternius, Kenney. Keep a CREDITS file for anything CC-BY. Avoid CC-BY-NC. three.js MIT, postprocessing Zlib, n8ao MIT.
