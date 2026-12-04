import { parseTerrainGrid, sampleTerrainHeight } from '../sim/obstacles';
import type { ForestDensity } from '../sim/protocol';

export type TerrainFeature =
  | {
      kind: 'flat';
      x: number;
      y: number;
      radius: number;
      blend: number;
    }
  | {
      kind: 'pit';
      x: number;
      y: number;
      radius: number;
      depth: number;
      blend: number;
    };

export interface ForestPatch {
  x: number;
  y: number;
  radius: number;
  count: number;
  min_radius: number;
  max_radius: number;
  min_height: number;
  max_height: number;
}

export type WorldObstacle =
  | {
      kind: 'box';
      x: number;
      y: number;
      sx: number;
      sy: number;
      half_x: number;
      half_y: number;
      height: number;
      yaw: number;
    }
  | {
      kind: 'cylinder';
      x: number;
      y: number;
      radius: number;
      height: number;
    }
  | {
      kind: 'tree';
      x: number;
      y: number;
      radius: number;
      height: number;
    };

export interface PadSite {
  id: string;
  name: string;
  x: number;
  y: number;
  radiusM: number;
  landmarkHint: string;
}

export interface WorldMeta {
  seed: number;
  sizeM: number;
  town: {
    x: number;
    y: number;
    radius: number;
    buildingCount: number;
  };
  lake: {
    x: number;
    y: number;
    radius: number;
    depth: number;
    waterLevelZ: number;
  };
  forestPatches: ForestPatch[];
  pads: PadSite[];
}

export interface GeneratedWorld {
  configJson: string;
  meta: WorldMeta;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function dist2d(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function cardinalSector(x: number, y: number): string {
  const ang = (Math.atan2(x, y) * 180) / Math.PI;
  const norm = ((ang % 360) + 360) % 360;
  if (norm < 22.5 || norm >= 337.5) return 'north';
  if (norm < 67.5) return 'northeast';
  if (norm < 112.5) return 'east';
  if (norm < 157.5) return 'southeast';
  if (norm < 202.5) return 'south';
  if (norm < 247.5) return 'southwest';
  if (norm < 292.5) return 'west';
  return 'northwest';
}

function describeLandmark(
  x: number,
  y: number,
  town: { x: number; y: number; radius: number },
  lake: { x: number; y: number; radius: number },
  forestPatches: ForestPatch[],
): string {
  const dTown = dist2d(x, y, town.x, town.y) - town.radius;
  if (dTown < 22) return 'inside the town plaza';
  if (dTown < 85) return 'next to the town';

  const dLake = dist2d(x, y, lake.x, lake.y) - lake.radius;
  if (dLake < 65) return 'near the lake';

  let bestForest = 1e9;
  for (const p of forestPatches) {
    const df = dist2d(x, y, p.x, p.y) - p.radius;
    if (df < bestForest) bestForest = df;
  }
  if (bestForest < 40) return 'beside the dense woods';

  return `on the ${cardinalSector(x, y)} ridge`;
}

export interface WorldGenOptions {
  forestDensity?: ForestDensity;
}

/**
 * Deterministic seeded world generator producing a sim-core config JSON extending GameSim.default_config().
 */
export function generateWorld(
  defaultConfigJson: string,
  seed: number,
  options?: WorldGenOptions,
): GeneratedWorld {
  const rng = mulberry32(seed || 1);

  let baseCfg: Record<string, unknown> = {};
  try {
    if (defaultConfigJson) {
      baseCfg = JSON.parse(defaultConfigJson) as Record<string, unknown>;
    }
  } catch {
    baseCfg = {};
  }

  const baseWorld =
    baseCfg.world && typeof baseCfg.world === 'object'
      ? (baseCfg.world as Record<string, unknown>)
      : {};
  const sizeM = typeof baseWorld.size_m === 'number' && baseWorld.size_m > 200 ? baseWorld.size_m : 1000;
  const halfBound = sizeM * 0.42;

  const features: TerrainFeature[] = [];
  const obstacles: WorldObstacle[] = [];

  // 1. Launch pad at origin (0, 0)
  features.push({
    kind: 'flat',
    x: 0,
    y: 0,
    radius: 22,
    blend: 14,
  });

  // 2. Small town on a flat terrain feature (10-20 buildings)
  const townAngle = rng() * Math.PI * 2;
  const townDist = 195 + rng() * 65;
  const townX = Math.cos(townAngle) * townDist;
  const townY = Math.sin(townAngle) * townDist;
  const townRadius = 64;
  features.push({
    kind: 'flat',
    x: townX,
    y: townY,
    radius: townRadius,
    blend: 18,
  });

  const townYaw = rng() * Math.PI * 0.5;
  const cosT = Math.cos(townYaw);
  const sinT = Math.sin(townYaw);
  const buildingCount = 14 + Math.floor(rng() * 5); // 14-18 buildings (within 10-20)
  const placedBuildings: Array<{ x: number; y: number; r: number }> = [];

  // Town plaza pad sits slightly offset from town center, buildings surround streets
  let attempts = 0;
  while (placedBuildings.length < buildingCount && attempts < 240) {
    attempts++;
    const ring = 20 + rng() * 34;
    const a = rng() * Math.PI * 2;
    const lx = Math.cos(a) * ring;
    const ly = Math.sin(a) * ring;
    // Keep clear main avenues along local X and Y axes
    if (Math.abs(lx) < 8 || Math.abs(ly) < 8) continue;

    const wx = townX + lx * cosT - ly * sinT;
    const wy = townY + lx * sinT + ly * cosT;
    const sx = 6 + rng() * 7;
    const sy = 6 + rng() * 7;
    const footprintR = Math.hypot(sx, sy) * 0.5 + 3.0;

    if (placedBuildings.some((b) => dist2d(wx, wy, b.x, b.y) < b.r + footprintR)) {
      continue;
    }

    placedBuildings.push({ x: wx, y: wy, r: footprintR });
    obstacles.push({
      kind: 'box',
      x: wx,
      y: wy,
      sx,
      sy,
      // sim-core boxes are axis-aligned half extents (no yaw), so draw exactly what collides
      half_x: sx * 0.5,
      half_y: sy * 0.5,
      height: 6 + rng() * 17,
      yaw: 0,
    });
  }

  // 3. Lake basin (pit terrain feature) placed clear of origin & town
  const lakeSide = rng() < 0.5 ? 1 : -1;
  const lakeAngle = townAngle + lakeSide * (0.72 + rng() * 0.9) * Math.PI;
  const lakeDist = 215 + rng() * 95;
  const lakeX = clamp(Math.cos(lakeAngle) * lakeDist, -halfBound + 80, halfBound - 80);
  const lakeY = clamp(Math.sin(lakeAngle) * lakeDist, -halfBound + 80, halfBound - 80);
  const lakeRadius = 66;
  const lakeDepth = 11;
  features.push({
    kind: 'pit',
    x: lakeX,
    y: lakeY,
    radius: lakeRadius,
    depth: lakeDepth,
    blend: 18,
  });

  // 4. Flat pads for contracts (Town Plaza + 5 outpost pads distributed so 300-700 m pairs exist)
  const pads: PadSite[] = [
    {
      id: 'pad-town',
      name: 'TOWN PLAZA',
      x: townX,
      y: townY,
      radiusM: 12,
      landmarkHint: 'inside the town plaza',
    },
  ];

  const outpostNames = [
    'LAKESIDE DOCK',
    'NORTH OVERLOOK',
    'TIMBER DEPOT',
    'SOUTH STATION',
    'RIDGE RELAY',
  ];

  // Place first outpost near the lake shoreline so one contract is reliably near the lake
  const shoreAngle = Math.atan2(-lakeY, -lakeX) + (rng() - 0.5) * 1.1;
  const shoreDist = lakeRadius + 30;
  const lakePadX = clamp(lakeX + Math.cos(shoreAngle) * shoreDist, -halfBound, halfBound);
  const lakePadY = clamp(lakeY + Math.sin(shoreAngle) * shoreDist, -halfBound, halfBound);
  features.push({ kind: 'flat', x: lakePadX, y: lakePadY, radius: 15, blend: 12 });
  pads.push({
    id: 'pad-lake',
    name: outpostNames[0],
    x: lakePadX,
    y: lakePadY,
    radiusM: 15,
    landmarkHint: 'near the lake',
  });

  // Place remaining 4 outpost pads in distinct outer quadrants (radius 250-405 m)
  const sectorAngles = [
    townAngle + Math.PI * 0.45,
    townAngle + Math.PI * 0.95,
    townAngle + Math.PI * 1.45,
    townAngle + Math.PI * 1.8,
  ];
  for (let i = 0; i < 4; i++) {
    let px = 0;
    let py = 0;
    for (let k = 0; k < 40; k++) {
      const ang = sectorAngles[i] + (rng() - 0.5) * 0.65;
      const r = 240 + rng() * 155;
      const cx = clamp(Math.cos(ang) * r, -halfBound, halfBound);
      const cy = clamp(Math.sin(ang) * r, -halfBound, halfBound);

      const clearOrigin = dist2d(cx, cy, 0, 0) > 130;
      const clearTown = dist2d(cx, cy, townX, townY) > townRadius + 45;
      const clearLake = dist2d(cx, cy, lakeX, lakeY) > lakeRadius + 32;
      const clearPads = pads.every((p) => dist2d(cx, cy, p.x, p.y) > 170);
      if (clearOrigin && clearTown && clearLake && clearPads) {
        px = cx;
        py = cy;
        break;
      }
      px = cx;
      py = cy;
    }

    features.push({ kind: 'flat', x: px, y: py, radius: 15, blend: 12 });
    pads.push({
      id: `pad-${i + 2}`,
      name: outpostNames[i + 1],
      x: px,
      y: py,
      radiusM: 15,
      landmarkHint: '',
    });
  }

  // 5. Dense forest patches (avoid origin, town, lake, pads)
  const density: ForestDensity = options?.forestDensity ?? 'standard';
  const targetPatches = density === 'sparse' ? 3 : density === 'dense' ? 9 : 6;
  const maxPatchTries = density === 'dense' ? 240 : 160;
  const countMult = density === 'sparse' ? 0.55 : density === 'dense' ? 1.45 : 1.0;

  const forestPatches: ForestPatch[] = [];
  let patchTries = 0;
  while (forestPatches.length < targetPatches && patchTries < maxPatchTries) {
    patchTries++;
    const r = 110 + rng() * 285;
    const a = rng() * Math.PI * 2;
    const fx = clamp(Math.cos(a) * r, -halfBound + 30, halfBound - 30);
    const fy = clamp(Math.sin(a) * r, -halfBound + 30, halfBound - 30);
    const fRadius = 46 + rng() * 26;

    if (dist2d(fx, fy, 0, 0) < fRadius + 34) continue;
    if (dist2d(fx, fy, townX, townY) < fRadius + townRadius + 24) continue;
    if (dist2d(fx, fy, lakeX, lakeY) < fRadius + lakeRadius + 24) continue;
    if (pads.some((p) => dist2d(fx, fy, p.x, p.y) < fRadius + p.radiusM + 14)) continue;
    if (forestPatches.some((p) => dist2d(fx, fy, p.x, p.y) < fRadius + p.radius - 10)) continue;

    forestPatches.push({
      x: fx,
      y: fy,
      radius: fRadius,
      count: Math.max(8, Math.round((26 + Math.floor(rng() * 14)) * countMult)),
      min_radius: 2.0,
      max_radius: 3.8,
      min_height: 8.5,
      max_height: 17.5,
    });
  }

  // Update landmark hints now that forest patches exist
  for (const pad of pads) {
    if (!pad.landmarkHint) {
      pad.landmarkHint = describeLandmark(
        pad.x,
        pad.y,
        { x: townX, y: townY, radius: townRadius },
        { x: lakeX, y: lakeY, radius: lakeRadius },
        forestPatches,
      );
    }
  }

  // 6. Rocks as cylinders (8-12 rocks outside clearings and water)
  const targetRocks = 10;
  let rockTries = 0;
  let rockCount = 0;
  while (rockCount < targetRocks && rockTries < 200) {
    rockTries++;
    const r = 65 + rng() * 345;
    const a = rng() * Math.PI * 2;
    const rx = clamp(Math.cos(a) * r, -halfBound, halfBound);
    const ry = clamp(Math.sin(a) * r, -halfBound, halfBound);
    const rad = 1.9 + rng() * 2.5;
    const h = 2.0 + rng() * 3.8;

    if (dist2d(rx, ry, 0, 0) < 42) continue;
    if (dist2d(rx, ry, townX, townY) < townRadius + 16) continue;
    if (dist2d(rx, ry, lakeX, lakeY) < lakeRadius + 12) continue;
    if (pads.some((p) => dist2d(rx, ry, p.x, p.y) < p.radiusM + 14)) continue;

    obstacles.push({
      kind: 'cylinder',
      x: rx,
      y: ry,
      radius: rad,
      height: h,
    });
    rockCount++;
  }

  // 7. Forest integration: adapt to engine default_config().world.forest if present
  const existingForest =
    baseWorld.forest && typeof baseWorld.forest === 'object'
      ? ({ ...(baseWorld.forest as Record<string, unknown>) } as Record<string, unknown>)
      : null;

  let nextForest: Record<string, unknown>;
  if (existingForest && 'patches' in existingForest) {
    nextForest = {
      ...existingForest,
      seed,
      patches: forestPatches,
    };
  } else {
    // Expand dense forest patches into tree obstacles (keeping clear of pads/town/lake)
    for (const patch of forestPatches) {
      let placed = 0;
      let tries = 0;
      while (placed < patch.count && tries < patch.count * 8) {
        tries++;
        const rr = Math.sqrt(rng()) * patch.radius;
        const aa = rng() * Math.PI * 2;
        const tx = patch.x + Math.cos(aa) * rr;
        const ty = patch.y + Math.sin(aa) * rr;

        if (dist2d(tx, ty, 0, 0) < 28) continue;
        if (dist2d(tx, ty, townX, townY) < townRadius + 10) continue;
        if (dist2d(tx, ty, lakeX, lakeY) < lakeRadius + 10) continue;
        if (pads.some((p) => dist2d(tx, ty, p.x, p.y) < p.radiusM + 10)) continue;

        const rad = patch.min_radius + rng() * (patch.max_radius - patch.min_radius);
        const h = patch.min_height + rng() * (patch.max_height - patch.min_height);
        obstacles.push({
          kind: 'tree',
          x: tx,
          y: ty,
          radius: rad,
          height: h,
        });
        placed++;
      }
    }

    if (existingForest) {
      nextForest = { ...existingForest };
      if ('seed' in nextForest) nextForest.seed = seed;
      if ('count' in nextForest) nextForest.count = 0;
      if ('tree_count' in nextForest) nextForest.tree_count = 0;
      if ('num_trees' in nextForest) nextForest.num_trees = 0;
      if ('density' in nextForest) nextForest.density = 0;
    } else {
      nextForest = {
        seed,
        patches: [],
      };
    }
  }

  const baseTerrain =
    baseWorld.terrain && typeof baseWorld.terrain === 'object'
      ? (baseWorld.terrain as Record<string, unknown>)
      : {};

  const terrainMaxH =
    typeof baseWorld.terrain_max_height_m === 'number' && baseWorld.terrain_max_height_m > 0
      ? baseWorld.terrain_max_height_m
      : 22;

  const nextConfig = {
    ...baseCfg,
    world: {
      ...baseWorld,
      size_m: sizeM,
      terrain_max_height_m: terrainMaxH,
      terrain: {
        ...baseTerrain,
        features,
      },
      forest: nextForest,
      obstacles,
    },
  };

  return {
    configJson: JSON.stringify(nextConfig),
    meta: {
      seed,
      sizeM,
      town: {
        x: townX,
        y: townY,
        radius: townRadius,
        buildingCount: placedBuildings.length,
      },
      lake: {
        x: lakeX,
        y: lakeY,
        radius: lakeRadius,
        depth: lakeDepth,
        waterLevelZ: -lakeDepth * 0.4,
      },
      forestPatches,
      pads,
    },
  };
}

/**
 * Samples the actual engine-generated terrain grid around the lake basin
 * to determine the exact water plane elevation.
 */
export function computeWaterLevelFromTerrain(
  terrainJson: string,
  lake: WorldMeta['lake'],
): number {
  const grid = parseTerrainGrid(terrainJson);
  if (!grid) return lake.waterLevelZ;

  const centerZ = sampleTerrainHeight(grid, lake.x, lake.y);
  let rimSum = 0;
  let rimMin = Infinity;
  const samples = 16;
  const rimR = lake.radius + 14;
  for (let i = 0; i < samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    const h = sampleTerrainHeight(grid, lake.x + Math.cos(a) * rimR, lake.y + Math.sin(a) * rimR);
    rimSum += h;
    if (h < rimMin) rimMin = h;
  }
  const rimAvg = rimSum / samples;
  const level = centerZ + (rimAvg - centerZ) * 0.56;
  return clamp(level, centerZ + 1.5, rimMin - 0.6);
}
