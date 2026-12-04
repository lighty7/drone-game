import React from 'react';

interface CompassStripProps {
  headingDeg: number;
}

const CARDINALS: Record<number, string> = {
  0: 'N',
  45: 'NE',
  90: 'E',
  135: 'SE',
  180: 'S',
  225: 'SW',
  270: 'W',
  315: 'NW',
};

const PX_PER_DEG = 2.4;

export const CompassStrip: React.FC<CompassStripProps> = ({ headingDeg }) => {
  const normHeading = ((headingDeg % 360) + 360) % 360;
  const centerTick = Math.round(normHeading / 5) * 5;
  const ticks: Array<{ deg: number; dx: number; label?: string; major: boolean }> = [];

  for (let offset = -55; offset <= 55; offset += 5) {
    const rawDeg = centerTick + offset;
    const deg = ((rawDeg % 360) + 360) % 360;
    const diff = rawDeg - normHeading;
    const dx = diff * PX_PER_DEG;
    const major = deg % 15 === 0;
    const label = CARDINALS[deg] ?? (deg % 30 === 0 ? String(deg).padStart(3, '0') : undefined);
    ticks.push({ deg, dx, label, major });
  }

  return (
    <div className="hud-compass">
      <div className="hud-compass-track">
        {ticks.map((t, idx) => (
          <div
            key={`${t.deg}-${idx}`}
            className={`hud-compass-tick ${t.major ? 'major' : ''}`}
            style={{ transform: `translateX(${t.dx.toFixed(1)}px)` }}
          >
            <div className="hud-compass-mark" />
            {t.label && <span className="hud-compass-label">{t.label}</span>}
          </div>
        ))}
      </div>
      <div className="hud-compass-caret" />
      <div className="hud-compass-readout">{String(Math.round(normHeading) % 360).padStart(3, '0')}°</div>
    </div>
  );
};
