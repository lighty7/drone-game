import React from 'react';

interface AttitudeHorizonProps {
  pitchDeg: number;
  rollDeg: number;
}

const PITCH_RINGS = [-30, -20, -10, 10, 20, 30];
const PX_PER_DEG = 2.1;

export const AttitudeHorizon: React.FC<AttitudeHorizonProps> = ({ pitchDeg, rollDeg }) => {
  const pitchOffset = Math.max(-75, Math.min(75, pitchDeg * PX_PER_DEG));

  return (
    <div className="hud-horizon" aria-label="Attitude horizon">
      <svg viewBox="-110 -110 220 220" className="hud-horizon-svg">
        <defs>
          <clipPath id="horizon-clip">
            <circle cx="0" cy="0" r="88" />
          </clipPath>
        </defs>

        <g clipPath="url(#horizon-clip)">
          <g transform={`rotate(${-rollDeg.toFixed(2)}) translate(0, ${pitchOffset.toFixed(2)})`}>
            {/* Horizon line */}
            <line x1="-130" y1="0" x2="-22" y2="0" stroke="#7fd8be" strokeWidth="1.5" strokeOpacity="0.85" />
            <line x1="22" y1="0" x2="130" y2="0" stroke="#7fd8be" strokeWidth="1.5" strokeOpacity="0.85" />

            {/* Pitch ladder */}
            {PITCH_RINGS.map((deg) => {
              const y = -deg * PX_PER_DEG;
              const isNeg = deg < 0;
              const halfW = Math.abs(deg) === 20 ? 32 : 24;
              return (
                <g key={deg} transform={`translate(0, ${y})`}>
                  <line
                    x1={-halfW}
                    y1="0"
                    x2="-10"
                    y2="0"
                    stroke="#d7e2ea"
                    strokeWidth="1.2"
                    strokeDasharray={isNeg ? '4 3' : undefined}
                    strokeOpacity="0.7"
                  />
                  <line
                    x1="10"
                    y1="0"
                    x2={halfW}
                    y2="0"
                    stroke="#d7e2ea"
                    strokeWidth="1.2"
                    strokeDasharray={isNeg ? '4 3' : undefined}
                    strokeOpacity="0.7"
                  />
                  <text
                    x={halfW + 4}
                    y="3"
                    fill="#d7e2ea"
                    fillOpacity="0.75"
                    fontSize="8"
                    fontFamily="monospace"
                  >
                    {Math.abs(deg)}
                  </text>
                </g>
              );
            })}
          </g>
        </g>

        {/* Outer bank arc */}
        <path
          d="M -68 -68 A 96 96 0 0 1 68 -68"
          fill="none"
          stroke="#9ab0bf"
          strokeWidth="1.1"
          strokeOpacity="0.5"
        />
        {[-45, -30, -15, 0, 15, 30, 45].map((a) => {
          const rad = ((a - 90) * Math.PI) / 180;
          const r1 = 92;
          const r2 = a === 0 ? 100 : 96;
          return (
            <line
              key={a}
              x1={Math.cos(rad) * r1}
              y1={Math.sin(rad) * r1}
              x2={Math.cos(rad) * r2}
              y2={Math.sin(rad) * r2}
              stroke="#d7e2ea"
              strokeWidth={a === 0 ? '1.6' : '1'}
              strokeOpacity="0.7"
            />
          );
        })}

        {/* Fixed aircraft boresight reticle */}
        <path
          d="M -18 0 L -6 0 L 0 5 L 6 0 L 18 0"
          fill="none"
          stroke="#f0a500"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="0" cy="0" r="1.6" fill="#f0a500" />
      </svg>
    </div>
  );
};
