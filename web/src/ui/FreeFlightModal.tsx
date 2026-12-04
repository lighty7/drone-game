import React, { useEffect, useState } from 'react';
import type { ForestDensity, TimeOfDay } from '../sim/protocol';

interface FreeFlightModalProps {
  open: boolean;
  currentSeed: number;
  forestDensity: ForestDensity;
  timeOfDay: TimeOfDay;
  onLaunch: (seed: number, forestDensity: ForestDensity, timeOfDay: TimeOfDay) => void;
  onBack: () => void;
  onClickBlip: () => void;
  onBackBlip: () => void;
}

const DENSITY_OPTIONS: Array<{ value: ForestDensity; label: string; desc: string }> = [
  { value: 'sparse', label: 'SPARSE', desc: '3 forest patches, wider clearings' },
  { value: 'standard', label: 'STANDARD', desc: '6 forest patches (default sector)' },
  { value: 'dense', label: 'DENSE', desc: '9 forest patches, tight canopy lines' },
];

const TOD_OPTIONS: Array<{ value: TimeOfDay; label: string; desc: string }> = [
  { value: 'dawn', label: 'DAWN', desc: 'Low warm sun and amber horizon' },
  { value: 'midday', label: 'MIDDAY', desc: 'Clear high sun and crisp shadows' },
  { value: 'dusk', label: 'DUSK', desc: 'Cool slate twilight and long glare' },
];

export const FreeFlightModal: React.FC<FreeFlightModalProps> = ({
  open,
  currentSeed,
  forestDensity,
  timeOfDay,
  onLaunch,
  onBack,
  onClickBlip,
  onBackBlip,
}) => {
  const [seedInput, setSeedInput] = useState(String(currentSeed));
  const [density, setDensity] = useState<ForestDensity>(forestDensity);
  const [tod, setTod] = useState<TimeOfDay>(timeOfDay);

  useEffect(() => {
    if (open) {
      setSeedInput(String(currentSeed));
      setDensity(forestDensity);
      setTod(timeOfDay);
    }
  }, [open, currentSeed, forestDensity, timeOfDay]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBackBlip();
        onBack();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onBack, onBackBlip]);

  if (!open) return null;

  const handleLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(seedInput, 10);
    const nextSeed = Number.isFinite(parsed) && parsed > 0 ? parsed : currentSeed;
    onClickBlip();
    onLaunch(nextSeed, density, tod);
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        onBackBlip();
        onBack();
      }}
    >
      <form
        className="briefing-modal screen-fade"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleLaunch}
      >
        <div className="settings-hdr">
          <div>
            <h2>FREE FLIGHT SETUP</h2>
            <div className="board-sub">NO CONTRACT | NO DEADLINE | UNLIMITED PRACTICE</div>
          </div>
          <button
            type="button"
            className="hud-btn"
            onClick={() => {
              onBackBlip();
              onBack();
            }}
          >
            BACK [ESC]
          </button>
        </div>

        <div className="freeflight-body">
          <div className="freeflight-section">
            <span className="hud-label">FOREST DENSITY</span>
            <div className="option-cards">
              {DENSITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`option-card ${density === opt.value ? 'active' : ''}`}
                  onClick={() => {
                    onClickBlip();
                    setDensity(opt.value);
                  }}
                >
                  <div className="option-card-title">{opt.label}</div>
                  <div className="option-card-desc">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="freeflight-section">
            <span className="hud-label">TIME OF DAY</span>
            <div className="option-cards">
              {TOD_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`option-card ${tod === opt.value ? 'active' : ''}`}
                  onClick={() => {
                    onClickBlip();
                    setTod(opt.value);
                  }}
                >
                  <div className="option-card-title">{opt.label}</div>
                  <div className="option-card-desc">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="freeflight-seed-row">
            <label className="hud-label" htmlFor="ff-seed-input">
              SECTOR SEED
            </label>
            <div className="seed-form">
              <input
                id="ff-seed-input"
                type="number"
                min={1}
                max={9999999}
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                className="seed-input"
              />
              <button
                type="button"
                className="hud-btn"
                onClick={() => {
                  onClickBlip();
                  setSeedInput(String(Math.floor(1000 + Math.random() * 90000)));
                }}
              >
                RANDOMIZE
              </button>
            </div>
          </div>
        </div>

        <div className="briefing-ftr">
          <button
            type="button"
            className="hud-btn"
            onClick={() => {
              onBackBlip();
              onBack();
            }}
          >
            CANCEL
          </button>
          <button type="submit" className="hud-btn active">
            LAUNCH FREE FLIGHT
          </button>
        </div>
      </form>
    </div>
  );
};
