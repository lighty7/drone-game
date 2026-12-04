import React from 'react';
import { DIFFICULTY_LABELS, type CombatHudView } from '../game/combat';

interface CombatHudProps {
  view: CombatHudView;
  damagePct: number;
}

/** Push an off-screen direction (angle clockwise from up) to an ellipse near the screen edge. */
function edgePos(angleDeg: number, margin = 0.08): { left: string; top: string } {
  const a = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const rx = 0.5 - margin;
  const ry = 0.5 - margin - 0.04;
  const s = 1 / Math.max(Math.abs(dx) / rx, Math.abs(dy) / ry, 1e-6);
  return { left: `${(0.5 + dx * s) * 100}%`, top: `${(0.5 + dy * s) * 100}%` };
}

export const CombatHud: React.FC<CombatHudProps> = ({ view, damagePct }) => {
  if (!view.active) return null;

  const lockLabel =
    view.lockState === 2
      ? 'LOCKED  [G] FIRE MISSILE'
      : view.lockState === 1
        ? `ACQUIRING ${Math.round(view.lockProgress * 100)}%`
        : '';
  const cd = view.missileCdSec > 0.05;

  return (
    <div className="combat-hud" aria-hidden="true">
      {(view.hitFlash > 0.02 || damagePct > 75) && (
        <div
          className="combat-damage-flash"
          style={{ opacity: Math.min(1, Math.max(view.hitFlash, damagePct > 75 ? 0.35 : 0)) }}
        />
      )}

      {view.crosshair.onScreen && (
        <div
          className={`combat-crosshair ${view.hitMarker > 0.05 ? 'hit' : ''} ${view.overheated ? 'overheated' : ''}`}
          style={{ left: `${view.crosshair.x * 100}%`, top: `${view.crosshair.y * 100}%` }}
        >
          {lockLabel && (
            <span
              className="combat-marker-label"
              style={{
                color: view.lockState === 2 ? '#3dff7a' : '#ffe14a',
                left: '50%',
                top: '100%',
                transform: 'translateX(-50%)',
                marginTop: 14,
              }}
            >
              {lockLabel}
            </span>
          )}
        </div>
      )}

      {view.markers.map((m) => {
        const courier = m.type === 1;
        const isLock = view.lockTargetId === m.id && view.lockState > 0;
        if (m.onScreen) {
          const size = Math.max(22, Math.min(78, 1500 / Math.max(20, m.distM)));
          const cls = `combat-marker ${courier ? 'courier' : ''} ${
            isLock ? (view.lockState === 2 ? 'locked' : 'acquiring') : ''
          } ${m.charging ? 'charging' : ''}`;
          return (
            <div
              key={m.id}
              className={cls}
              style={{
                left: `${m.x * 100}%`,
                top: `${m.y * 100}%`,
                width: size,
                height: size,
              }}
            >
              <span className="combat-marker-label">
                {courier ? 'COURIER' : 'HUNTER'} {Math.round(m.distM)}m
              </span>
              {isLock && view.lockState === 1 && (
                <div className="combat-marker-bar">
                  <i style={{ width: `${Math.round(view.lockProgress * 100)}%` }} />
                </div>
              )}
            </div>
          );
        }
        const pos = edgePos(m.angleDeg);
        return (
          <div
            key={m.id}
            className={`combat-arrow ${courier ? 'courier' : ''}`}
            style={{
              left: pos.left,
              top: pos.top,
              transform: `translate(-50%, -50%) rotate(${m.angleDeg}deg)`,
            }}
          />
        );
      })}

      {view.incoming.active && (
        <>
          <div className="combat-warning">MISSILE INCOMING [V] FLARE</div>
          {(() => {
            const pos = view.incoming.onScreen
              ? { left: `${view.incoming.x * 100}%`, top: `${view.incoming.y * 100}%` }
              : edgePos(view.incoming.angleDeg, 0.14);
            return (
              <div
                className="combat-warn-arrow"
                style={{
                  left: pos.left,
                  top: pos.top,
                  transform: view.incoming.onScreen
                    ? 'translate(-50%, -50%) rotate(180deg)'
                    : `translate(-50%, -50%) rotate(${view.incoming.angleDeg}deg)`,
                }}
              />
            );
          })()}
        </>
      )}

      <div className="combat-score">
        <span>{DIFFICULTY_LABELS[view.difficulty]}</span>
        <span>WAVE {view.wave}</span>
        <span>KILLS {view.kills}</span>
        <span>SCORE {view.score}</span>
        <span>HOSTILES {view.enemiesAlive}</span>
      </div>

      <div className="combat-status">
        <div className="row">
          <span>GUN HEAT</span>
          <span style={{ color: view.overheated ? '#ff3b30' : undefined }}>
            {view.overheated ? 'OVERHEAT' : `${Math.round(view.heat * 100)}%`}
          </span>
        </div>
        <div className={`combat-heat ${view.overheated || view.heat > 0.85 ? 'hot' : ''}`}>
          <i style={{ width: `${Math.round(Math.min(1, view.heat) * 100)}%` }} />
        </div>
        <div className="row">
          <span>MISSILES [G]</span>
          <span>
            {view.missiles}
            {cd ? ` (${view.missileCdSec.toFixed(1)}s)` : ''}
          </span>
        </div>
        <div className="row">
          <span>FLARES [V]</span>
          <span>{view.flares}</span>
        </div>
      </div>

      {view.waveBannerSec > 0 && (
        <div className="combat-banner">WAVE {view.wave} INCOMING</div>
      )}
    </div>
  );
};
