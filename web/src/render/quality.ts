import type { GraphicsPreset } from '../sim/protocol';

export interface QualityConfig {
  /** 'single' = one sun light whose small shadow frustum follows the drone; 'csm' = cascaded shadow maps. */
  shadows: 'single' | 'csm';
  cascades: number;
  shadowMapSize: number;
  /** Max distance (m) covered by shadows. */
  shadowFar: number;
  /** pmndrs postprocessing chain (bloom, SMAA, vignette, CA, AgX). */
  post: boolean;
  /** 0 = cheap terrain (2 textured layers, no normal maps), 1 = full layered PBR terrain. */
  terrainDetail: 0 | 1;
  anisotropy: number;
  maxPixelRatio: number;
  /** 0 = static vegetation, 1 = wind sway. */
  vegetationDetail: 0 | 1;
}

export const QUALITY: Record<GraphicsPreset, QualityConfig> = {
  low: {
    shadows: 'single',
    cascades: 1,
    shadowMapSize: 1024,
    shadowFar: 110,
    post: false,
    terrainDetail: 0,
    anisotropy: 2,
    maxPixelRatio: 1,
    vegetationDetail: 0,
  },
  medium: {
    shadows: 'csm',
    cascades: 3,
    shadowMapSize: 1024,
    shadowFar: 320,
    post: false,
    terrainDetail: 1,
    anisotropy: 4,
    maxPixelRatio: 1.5,
    vegetationDetail: 1,
  },
  high: {
    shadows: 'csm',
    cascades: 4,
    shadowMapSize: 2048,
    shadowFar: 500,
    post: true,
    terrainDetail: 1,
    anisotropy: 8,
    maxPixelRatio: 2,
    vegetationDetail: 1,
  },
};
