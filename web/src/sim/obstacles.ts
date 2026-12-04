export interface TerrainGrid {
  size_m: number;
  n: number;
  heights: number[];
}

export interface TreeObstacle {
  x: number;
  y: number;
  z: number;
  trunkRadius: number;
  trunkHeight: number;
  /** Total collision height from base z. */
  height?: number;
  canopyRadius: number;
  canopyHeight: number;
}

export interface BoxObstacle {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  yaw: number;
}

export interface RockObstacle {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export interface ParsedObstacles {
  trees: TreeObstacle[];
  boxes: BoxObstacle[];
  rocks: RockObstacle[];
}

export function parseTerrainGrid(json: string): TerrainGrid | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as Partial<TerrainGrid>;
    if (
      typeof raw.size_m === 'number' &&
      typeof raw.n === 'number' &&
      raw.n >= 2 &&
      Array.isArray(raw.heights) &&
      raw.heights.length === raw.n * raw.n
    ) {
      return {
        size_m: raw.size_m,
        n: raw.n,
        heights: raw.heights.map((h) => (typeof h === 'number' && Number.isFinite(h) ? h : 0)),
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function sampleTerrainHeight(grid: TerrainGrid | null, x: number, y: number): number {
  if (!grid) return 0;
  const { size_m, n, heights } = grid;
  const half = size_m * 0.5;
  const u = ((x + half) / size_m) * (n - 1);
  const v = ((y + half) / size_m) * (n - 1);

  const ix0 = Math.max(0, Math.min(n - 1, Math.floor(u)));
  const iy0 = Math.max(0, Math.min(n - 1, Math.floor(v)));
  const ix1 = Math.min(n - 1, ix0 + 1);
  const iy1 = Math.min(n - 1, iy0 + 1);
  const tx = Math.max(0, Math.min(1, u - ix0));
  const ty = Math.max(0, Math.min(1, v - iy0));

  const h00 = heights[iy0 * n + ix0] ?? 0;
  const h10 = heights[iy0 * n + ix1] ?? 0;
  const h01 = heights[iy1 * n + ix0] ?? 0;
  const h11 = heights[iy1 * n + ix1] ?? 0;

  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * ty;
}

/**
 * Height of the rendered terrain mesh at (x, y). The mesh is triangulated with the diagonal
 * from (col+1,row) to (col,row+1), so this mirrors that triangle split exactly.
 */
export function sampleMeshHeight(grid: TerrainGrid | null, x: number, y: number): number {
  if (!grid) return 0;
  const { size_m, n, heights } = grid;
  const half = size_m * 0.5;
  const u = Math.max(0, Math.min(n - 1, ((x + half) / size_m) * (n - 1)));
  const v = Math.max(0, Math.min(n - 1, ((y + half) / size_m) * (n - 1)));
  const ix = Math.min(n - 2, Math.floor(u));
  const iy = Math.min(n - 2, Math.floor(v));
  const tx = u - ix;
  const ty = v - iy;
  const h00 = heights[iy * n + ix] ?? 0;
  const h10 = heights[iy * n + ix + 1] ?? 0;
  const h01 = heights[(iy + 1) * n + ix] ?? 0;
  const h11 = heights[(iy + 1) * n + ix + 1] ?? 0;
  if (tx + ty <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * ty;
  return h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - ty);
}

type AnyRecord = Record<string, unknown>;

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function readPos(obj: AnyRecord): { x: number; y: number; z?: number } {
  const arr = Array.isArray(obj.pos)
    ? obj.pos
    : Array.isArray(obj.position)
      ? obj.position
      : Array.isArray(obj.center)
        ? obj.center
        : null;
  if (arr) {
    return {
      x: num(arr[0], 0),
      y: num(arr[1], 0),
      z: typeof arr[2] === 'number' ? arr[2] : undefined,
    };
  }
  return {
    x: num(obj.x, 0),
    y: num(obj.y, 0),
    z: typeof obj.z === 'number' ? obj.z : undefined,
  };
}

export function parseObstacles(json: string, terrain: TerrainGrid | null = null): ParsedObstacles {
  const trees: TreeObstacle[] = [];
  const boxes: BoxObstacle[] = [];
  const rocks: RockObstacle[] = [];
  if (!json) return { trees, boxes, rocks };

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { trees, boxes, rocks };
  }

  const pushEntry = (raw: unknown, forcedKind?: 'tree' | 'box' | 'rock') => {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as AnyRecord;
    const rawKind = String(obj.kind ?? obj.type ?? obj.shape ?? forcedKind ?? '').toLowerCase();
    const pos = readPos(obj);
    const baseZ = typeof obj.base_z === 'number' && Number.isFinite(obj.base_z) ? obj.base_z : undefined;
    const groundZ = baseZ ?? pos.z ?? sampleTerrainHeight(terrain, pos.x, pos.y);

    const isRock = rawKind === 'cylinder' || rawKind === 'rock';
    if (isRock) {
      const radius = num(obj.radius ?? obj.r, 2.2);
      const height = num(obj.height ?? obj.h ?? obj.sz, 3.0);
      rocks.push({
        x: pos.x,
        y: pos.y,
        z: groundZ,
        radius,
        height,
      });
      return;
    }

    const isBoxKind = rawKind === 'box' || rawKind === 'building';
    const isTree =
      !isBoxKind &&
      (rawKind === 'tree' ||
      rawKind === 'cone' ||
      'trunk_radius' in obj ||
      'canopy_radius' in obj ||
      ('radius' in obj && !('sx' in obj || 'size' in obj || 'half_extents' in obj || 'hx' in obj)));

    if (isTree) {
      const height = num(obj.height ?? obj.h ?? obj.sz, 10);
      const canopyRadius = num(obj.canopy_radius ?? obj.radius ?? obj.r, height * 0.28);
      const trunkRadius = num(obj.trunk_radius, Math.max(0.22, canopyRadius * 0.14));
      const trunkHeight = num(obj.trunk_height, height * 0.34);
      const canopyHeight = num(obj.canopy_height, Math.max(1.0, height - trunkHeight * 0.6));
      trees.push({
        x: pos.x,
        y: pos.y,
        z: groundZ,
        trunkRadius,
        trunkHeight,
        height,
        canopyRadius,
        canopyHeight,
      });
      return;
    }

    const sizeArr = Array.isArray(obj.size) ? obj.size : null;
    const halfArr = Array.isArray(obj.half_extents) ? obj.half_extents : null;
    const sx = sizeArr
      ? num(sizeArr[0], 6)
      : halfArr
        ? num(halfArr[0], 3) * 2
        : typeof obj.half_x === 'number'
          ? num(obj.half_x, 3) * 2
          : typeof obj.hx === 'number'
            ? num(obj.hx, 3) * 2
            : num(obj.sx ?? obj.width ?? obj.w ?? obj.dx, 6);
    const sy = sizeArr
      ? num(sizeArr[1], 6)
      : halfArr
        ? num(halfArr[1], 3) * 2
        : typeof obj.half_y === 'number'
          ? num(obj.half_y, 3) * 2
          : typeof obj.hy === 'number'
            ? num(obj.hy, 3) * 2
            : num(obj.sy ?? obj.depth ?? obj.d ?? obj.dy, 6);
    const sz = sizeArr
      ? num(sizeArr[2], 6)
      : halfArr
        ? num(halfArr[2], 3) * 2
        : num(obj.sz ?? obj.height ?? obj.h ?? obj.dz, 6);
    const yaw = num(obj.yaw ?? obj.rot_z ?? obj.angle, 0);

    const zBase = baseZ !== undefined ? baseZ : pos.z !== undefined ? pos.z : groundZ;
    boxes.push({
      x: pos.x,
      y: pos.y,
      z: zBase,
      sx,
      sy,
      sz,
      yaw,
    });
  };

  if (Array.isArray(parsed)) {
    for (const item of parsed) pushEntry(item);
  } else if (parsed && typeof parsed === 'object') {
    const rec = parsed as AnyRecord;
    if (Array.isArray(rec.obstacles)) {
      for (const item of rec.obstacles) pushEntry(item);
    }
    if (Array.isArray(rec.items)) {
      for (const item of rec.items) pushEntry(item);
    }
    if (Array.isArray(rec.trees)) {
      for (const item of rec.trees) pushEntry(item, 'tree');
    }
    if (Array.isArray(rec.boxes)) {
      for (const item of rec.boxes) pushEntry(item, 'box');
    }
    if (Array.isArray(rec.buildings)) {
      for (const item of rec.buildings) pushEntry(item, 'box');
    }
    if (Array.isArray(rec.rocks)) {
      for (const item of rec.rocks) pushEntry(item, 'rock');
    }
  }

  return { trees, boxes, rocks };
}
