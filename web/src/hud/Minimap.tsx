import React, { useEffect, useRef } from 'react';
import { parseObstacles, parseTerrainGrid, type ParsedObstacles, type TerrainGrid } from '../sim/obstacles';
import type { TargetZone } from '../sim/protocol';

interface MinimapProps {
  x: number;
  y: number;
  headingDeg: number;
  terrainJson: string;
  obstaclesJson: string;
  worldVersion: number;
  targetZone: TargetZone | null;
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
  targetZone,
}) => {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trailRef = useRef<Array<[number, number]>>([]);
  const worldSizeRef = useRef<number>(1000);
  const lastRevealRef = useRef<[number, number] | null>(null);

  // Rebuild static terrain/obstacles layer and reset fog-of-war when world changes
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

      // Terrain elevation shading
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

      const toPx = (wx: number, wy: number): [number, number] => [
        ((wx + worldSize * 0.5) / worldSize) * SIZE_PX,
        ((worldSize * 0.5 - wy) / worldSize) * SIZE_PX,
      ];

      // Trees
      bctx.fillStyle = 'rgba(84, 152, 92, 0.75)';
      for (const tr of obstacles.trees) {
        const [px, py] = toPx(tr.x, tr.y);
        const r = Math.max(1.4, (tr.canopyRadius / worldSize) * SIZE_PX);
        bctx.beginPath();
        bctx.arc(px, py, r, 0, Math.PI * 2);
        bctx.fill();
      }

      // Boxes / buildings
      bctx.fillStyle = 'rgba(175, 190, 204, 0.85)';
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

    // Reset fog-of-war canvas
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
  }, [terrainJson, obstaclesJson, worldVersion]);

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
    ctx.drawImage(base, 0, 0);

    // Draw breadcrumb trail
    const trail = trailRef.current;
    if (trail.length > 1) {
      ctx.strokeStyle = 'rgba(127, 216, 190, 0.55)';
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

    // Fuzzy delivery target circle hook (no exact center pin)
    if (targetZone) {
      const tx = ((targetZone.x + half) / worldSize) * SIZE_PX;
      const ty = ((half - targetZone.y) / worldSize) * SIZE_PX;
      const tr = Math.max(6, (targetZone.radiusM / worldSize) * SIZE_PX);

      ctx.save();
      ctx.fillStyle = 'rgba(240, 165, 0, 0.12)';
      ctx.strokeStyle = 'rgba(240, 165, 0, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(tx, ty, tr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (targetZone.label) {
        ctx.setLineDash([]);
        ctx.fillStyle = '#f0a500';
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(targetZone.label, tx, ty - tr - 4);
      }
      ctx.restore();
    }

    // Player heading arrow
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
  }, [x, y, headingDeg, targetZone]);

  return (
    <div className="hud-minimap">
      <div className="hud-minimap-hdr">
        <span>MAP N-UP</span>
        <span>{Math.round(x)}, {Math.round(y)}m</span>
      </div>
      <div className="hud-minimap-body">
        <canvas ref={displayCanvasRef} width={SIZE_PX} height={SIZE_PX} />
        <span className="hud-minimap-n">N</span>
      </div>
    </div>
  );
};
