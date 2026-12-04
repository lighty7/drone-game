import React, { useEffect } from 'react';

interface CreditsModalProps {
  open: boolean;
  version: string;
  onClose: () => void;
  onBackBlip: () => void;
}

const CREDIT_ITEMS = [
  {
    name: 'three.js',
    role: 'WebGL 3D scene rendering, terrain shading, instanced foliage, and cameras',
  },
  {
    name: 'Rust',
    role: 'Memory-safe deterministic fixed-timestep simulation core (game-core)',
  },
  {
    name: 'wasm-bindgen',
    role: 'WebAssembly bindings bridging Rust physics and the browser Web Worker',
  },
  {
    name: 'drone-sim physics',
    role: 'sim-core quadcopter aerodynamics, motor lag, wind gusts, battery sag, and collisions',
  },
];

export const CreditsModal: React.FC<CreditsModalProps> = ({
  open,
  version,
  onClose,
  onBackBlip,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBackBlip();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, onBackBlip]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Credits"
      onClick={() => {
        onBackBlip();
        onClose();
      }}
    >
      <div className="credits-modal screen-fade" onClick={(e) => e.stopPropagation()}>
        <div className="settings-hdr">
          <div>
            <h2>CREDITS</h2>
            <div className="board-sub">DRONE COURIER v{version}</div>
          </div>
          <button
            type="button"
            className="hud-btn"
            onClick={() => {
              onBackBlip();
              onClose();
            }}
          >
            CLOSE [ESC]
          </button>
        </div>

        <div className="credits-list">
          {CREDIT_ITEMS.map((item) => (
            <div key={item.name} className="credits-row">
              <div className="credits-name">{item.name}</div>
              <div className="credits-role">{item.role}</div>
            </div>
          ))}
        </div>

        <div className="credits-cc0-box">
          <span className="hud-label">THIRD-PARTY ASSETS</span>
          <div className="credits-cc0-text">CC0 asset credits will go here</div>
        </div>
      </div>
    </div>
  );
};
