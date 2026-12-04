import React, { useEffect, useRef } from 'react';
import {
  parseObstacles,
  parseTerrainGrid,
  type ParsedObstacles,
  type TerrainGrid,
} from '../sim/obstacles';
import type { TargetZone } from '../sim/protocol';
import type { WorldMeta } from '../game/world';

interface MinimapProps {
  x: number;
  y: number;
  headingDeg: number;
  terrainJson: string;
  obstaclesJson: string;
  worldVersion: number;
  fogResetKey: number;
  lake: WorldMeta['lake'] | null;
  targetZone: TargetZone | null;
  rotating: boolean;
  onToggleRotate: () => void;
}

const SIZE_PX = 184;
const REVEAL_RADIUS_M = 58;

export const Minimap: React.FC<MinimapProps> = ({
  x,
  y,
  headingDeg,
  terrainJson,
  obstaclesJson,
  worldVersion,
  fogResetKey,
  lake,
  targetZone,
  rotating,
  onToggleRotate,
}) => {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trailRef = useRef<Array<[number, number]>>([]);
  const worldSizeRef = useRef<number>(1000);
  const lastRevealRef = useRef<[number, number] | null>(null);

  // Rebuild static terrain/obstacles/water layer when world changes
  useEffect(() => {
    const grid: TerrainGrid | null = parseTerrainGrid(terrainJson);
    const worldSize = grid?.size_m ?? 1000;
    worldSizeRef.current = worldSize;
    const obstacles: ParsedObstacles = parseObstacles(obstaclesJson, grid);

    const base = document.createElement('canvas');
    base.width = SIZE_PX;
    base.height = SIZE_PX;
    const bctx = base.getContext('2d');
    if (bctx) {
      bctx.fillStyle = '#182128';
      bctx.fillRect(0, 0, SIZE_PX, SIZE_PX);

      if (grid) {
        const img = bctx.createImageData(SIZE_PX, SIZE_PX);
        for (let py = 0; py < SIZE_PX; py++) {
          const row = Math.floor(((SIZE_PX - 1 - py) / (SIZE_PX - 1)) * (grid.n - 1));
          for (let px = 0; px < SIZE_PX; px++) {
            const col = Math.floor((px / (SIZE_PX - 1)) * (grid.n - 1));
            const h = grid.heights[row * grid.n + col] ?? 0;
            const norm = Math.max(0, Math.min(1, (h + 20) / 48));
            const idx = (py * SIZE_PX + px) * 4;
            img.data[idx] = Math.round(24 + norm * 32);
            img.data[idx + 1] = Math.round(38 + norm * 36);
            img.data[idx + 2] = Math.round(30 + norm * 24);
            img.data[idx + 3] = 255;
          }
        }
        bctx.putImageData(img, 0, 0);
      }

      const toPx = (wx: number, wy: number): [number, number] => [
        ((wx + worldSize * 0.5) / worldSize) * SIZE_PX,
        ((worldSize * 0.5 - wy) / worldSize) * SIZE_PX,
      ];

      // Lake water tint
      if (lake) {
        const [lx, ly] = toPx(lake.x, lake.y);
        const lr = Math.max(4, ((lake.radius + 6) / worldSize) * SIZE_PX);
        bctx.fillStyle = 'rgba(28, 108, 142, 0.85)';
        bctx.beginPath();
        bctx.arc(lx, ly, lr, 0, Math.PI * 2);
        bctx.fill();
      }

      // Subtle 100m grid
      bctx.strokeStyle = 'rgba(180, 200, 215, 0.08)';
      bctx.lineWidth = 1;
      const stepPx = (100 / worldSize) * SIZE_PX;
      for (let g = stepPx; g < SIZE_PX; g += stepPx) {
        bctx.beginPath();
        bctx.moveTo(g, 0);
        bctx.lineTo(g, SIZE_PX);
        bctx.stroke();
        bctx.beginPath();
        bctx.moveTo(0, g);
        bctx.lineTo(SIZE_PX, g);
        bctx.stroke();
      }

      // Trees
      bctx.fillStyle = 'rgba(84, 152, 92, 0.75)';
      for (const tr of obstacles.trees) {
        const [px, py] = toPx(tr.x, tr.y);
        const r = Math.max(1.3, (tr.canopyRadius / worldSize) * SIZE_PX);
        bctx.beginPath();
        bctx.arc(px, py, r, 0, Math.PI * 2);
        bctx.fill();
      }

      // Rocks
      bctx.fillStyle = 'rgba(130, 138, 146, 0.85)';
      for (const rk of obstacles.rocks) {
        const [px, py] = toPx(rk.x, rk.y);
        const r = Math.max(1.4, (rk.radius / worldSize) * SIZE_PX);
        bctx.beginPath();
        bctx.arc(px, py, r, 0, Math.PI * 2);
        bctx.fill();
      }

      // Boxes / buildings
      bctx.fillStyle = 'rgba(175, 190, 204, 0.88)';
      for (const b of obstacles.boxes) {
        const [px, py] = toPx(b.x, b.y);
        const w = Math.max(2, (b.sx / worldSize) * SIZE_PX);
        const h = Math.max(2, (b.sy / worldSize) * SIZE_PX);
        bctx.save();
        bctx.translate(px, py);
        bctx.rotate(-b.yaw);
        bctx.fillRect(-w * 0.5, -h * 0.5, w, h);
        bctx.restore();
      }

      // Launch pad origin marker
      const [ox, oy] = toPx(0, 0);
      bctx.strokeStyle = '#f0a500';
      bctx.lineWidth = 1.2;
      bctx.beginPath();
      bctx.arc(ox, oy, 3.2, 0, Math.PI * 2);
      bctx.stroke();
    }
    baseCanvasRef.current = base;
  }, [terrainJson, obstaclesJson, worldVersion, lake]);

  // Reset fog-of-war on new world or contract start
  useEffect(() => {
    const fog = document.createElement('canvas');
    fog.width = SIZE_PX;
    fog.height = SIZE_PX;
    const fctx = fog.getContext('2d');
    if (fctx) {
      fctx.fillStyle = 'rgba(11, 15, 20, 0.9)';
      fctx.fillRect(0, 0, SIZE_PX, SIZE_PX);
    }
    fogCanvasRef.current = fog;
    trailRef.current = [];
    lastRevealRef.current = null;
  }, [worldVersion, fogResetKey]);

  // Update reveal trail and composite minimap frame
  useEffect(() => {
    const canvas = displayCanvasRef.current;
    const base = baseCanvasRef.current;
    const fog = fogCanvasRef.current;
    if (!canvas || !base || !fog) return;

    const worldSize = worldSizeRef.current;
    const half = worldSize * 0.5;
    const px = ((x + half) / worldSize) * SIZE_PX;
    const py = ((half - y) / worldSize) * SIZE_PX;

    // Update trail & erase fog-of-war around player
    const prev = lastRevealRef.current;
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) >= 2.5) {
      lastRevealRef.current = [x, y];
      trailRef.current.push([px, py]);
      if (trailRef.current.length > 600) {
        trailRef.current.shift();
      }

      const fctx = fog.getContext('2d');
      if (fctx) {
        const radiusPx = Math.max(8, (REVEAL_RADIUS_M / worldSize) * SIZE_PX);
        const grad = fctx.createRadialGradient(px, py, radiusPx * 0.45, px, py, radiusPx);
        grad.addColorStop(0, 'rgba(0,0,0,1)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        fctx.save();
        fctx.globalCompositeOperation = 'destination-out';
        fctx.fillStyle = grad;
        fctx.beginPath();
        fctx.arc(px, py, radiusPx, 0, Math.PI * 2);
        fctx.fill();
        fctx.restore();
      }
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, SIZE_PX, SIZE_PX);
    ctx.fillStyle = '#0b0f14';
    ctx.fillRect(0, 0, SIZE_PX, SIZE_PX);

    const center = SIZE_PX * 0.5;
    const rotRad = rotating ? (-headingDeg * Math.PI) / 180 : 0;

    ctx.save();
    if (rotating) {
      ctx.translate(center, center);
      ctx.rotate(rotRad);
      ctx.translate(-center, -center);
    }

    ctx.drawImage(base, 0, 0);

    // Draw breadcrumb trail
    const trail = trailRef.current;
    if (trail.length > 1) {
      ctx.strokeStyle = 'rgba(127, 216, 190, 0.58)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(trail[0][0], trail[0][1]);
      for (let i = 1; i < trail.length; i++) {
        ctx.lineTo(trail[i][0], trail[i][1]);
      }
      ctx.stroke();
    }

    // Apply fog-of-war veil over unexplored map
    ctx.drawImage(fog, 0, 0);

    // Pulsing fuzzy search circle (when hint tier allows)
    if (targetZone && targetZone.showCircle) {
      const tx = ((targetZone.x + half) / worldSize) * SIZE_PX;
      const ty = ((half - targetZone.y) / worldSize) * SIZE_PX;
      const tr = Math.max(6, (targetZone.radiusM / worldSize) * SIZE_PX);
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.0055);
      const pulseR = tr * (0.94 + 0.08 * pulse);

      ctx.save();
      ctx.fillStyle = `rgba(240, 165, 0, ${(0.09 + 0.09 * pulse).toFixed(3)})`;
      ctx.strokeStyle = `rgba(240, 165, 0, ${(0.65 + 0.3 * pulse).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(tx, ty, pulseR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Exact bearing line (ONLY in Circle + Exact Line hint tier)
    if (
      targetZone &&
      targetZone.showExactLine &&
      targetZone.exactPadX !== undefined &&
      targetZone.exactPadY !== undefined
    ) {
      const ex = ((targetZone.exactPadX + half) / worldSize) * SIZE_PX;
      const ey = ((half - targetZone.exactPadY) / worldSize) * SIZE_PX;
      ctx.save();
      ctx.strokeStyle = 'rgba(103, 194, 176, 0.9)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = '#67c2b0';
      ctx.beginPath();
      ctx.arc(ex, ey, 3.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Player heading arrow (rotates with heading in N-UP, points straight up in ROT)
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate((headingDeg * Math.PI) / 180);
    ctx.fillStyle = '#f5f8fa';
    ctx.strokeStyle = '#0b0f14';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // North indicator on rim
    const nAng = rotRad;
    const nx = center + Math.sin(nAng) * (center - 10);
    const ny = center - Math.cos(nAng) * (center - 10);
    ctx.save();
    ctx.fillStyle = '#f0a500';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    ctx.restore();
  }, [x, y, headingDeg, targetZone, rotating]);

  return (
    <div className="hud-minimap">
      <div className="hud-minimap-hdr">
        <button
          type="button"
          className="hud-minimap-toggle"
          onClick={onToggleRotate}
          title="Toggle North-Up / Rotating minimap"
        >
          {rotating ? 'MAP ROT' : 'MAP N-UP'}
        </button>
        <span>
          {Math.round(x)}, {Math.round(y)}m
        </span>
      </div>
      <div className="hud-minimap-body">
        <canvas ref={displayCanvasRef} width={SIZE_PX} height={SIZE_PX} />
      </div>
    </div>
  );
};
