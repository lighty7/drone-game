import React, { useEffect, useState } from 'react';
import { DIFFICULTY_LABELS, type CombatResult, type Difficulty } from '../game/combat';

const DIFFICULTY_OPTIONS: Array<{ value: Difficulty; desc: string }> = [
  { value: 0, desc: 'Slow reactions, wide aim error, long telegraphs. Score x1.0' },
  { value: 1, desc: 'Balanced hunters and couriers. Score x1.5' },
  { value: 2, desc: 'Fast reactions, accurate fire, tight telegraphs. Score x2.0' },
];

interface CombatSetupModalProps {
  open: boolean;
  difficulty: Difficulty;
  onLaunch: (difficulty: Difficulty) => void;
  onBack: () => void;
  onClickBlip: () => void;
  onBackBlip: () => void;
}

export const CombatSetupModal: React.FC<CombatSetupModalProps> = ({
  open,
  difficulty,
  onLaunch,
  onBack,
  onClickBlip,
  onBackBlip,
}) => {
  const [diff, setDiff] = useState<Difficulty>(difficulty);

  useEffect(() => {
    if (open) setDiff(difficulty);
  }, [open, difficulty]);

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
        onSubmit={(e) => {
          e.preventDefault();
          onClickBlip();
          onLaunch(diff);
        }}
      >
        <div className="settings-hdr">
          <div>
            <h2>COMBAT SETUP</h2>
            <div className="board-sub">HUNTERS CHASE YOU | COURIERS FLEE | SURVIVE THE WAVES</div>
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
            <span className="hud-label">DIFFICULTY</span>
            <div className="option-cards">
              {DIFFICULTY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`option-card ${diff === opt.value ? 'active' : ''}`}
                  onClick={() => {
                    onClickBlip();
                    setDiff(opt.value);
                  }}
                >
                  <div className="option-card-title">{DIFFICULTY_LABELS[opt.value]}</div>
                  <div className="option-card-desc">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>
          <div className="help-note">
            Gun: F / left mouse / right trigger. Missile: G / L2 (hold the crosshair on a target to
            lock). Flare: V / B. Chase couriers for bonus points. Crashing or taking 100% damage ends
            the run.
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
            LAUNCH COMBAT
          </button>
        </div>
      </form>
    </div>
  );
};

interface CombatResultScreenProps {
  open: boolean;
  result: CombatResult | null;
  onRetry: () => void;
  onQuit: () => void;
}

export const CombatResultScreen: React.FC<CombatResultScreenProps> = ({
  open,
  result,
  onRetry,
  onQuit,
}) => {
  if (!open || !result) return null;
  const mm = Math.floor(result.timeSec / 60);
  const ss = Math.floor(result.timeSec % 60)
    .toString()
    .padStart(2, '0');
  return (
    <div className="modal-backdrop">
      <div className="result-modal screen-fade">
        <div className="settings-hdr">
          <div>
            <h2 className="text-danger">DRONE DOWN</h2>
            <div className="board-sub">
              COMBAT | {DIFFICULTY_LABELS[result.difficulty]} | SEED {result.seed}
            </div>
          </div>
          <span className="outcome-badge fail">WAVE {result.wave}</span>
        </div>

        <div className="result-failure-banner">CAUSE: {result.reason}</div>

        <div className="result-grid">
          <div className="spec-box">
            <span className="hud-label">KILLS</span>
            <div className="spec-val">{result.kills}</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">HUNTERS DOWNED</span>
            <div className="spec-val">{result.hunterKills}</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">COURIERS DOWNED</span>
            <div className="spec-val">{result.courierKills}</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">SURVIVED</span>
            <div className="spec-val">
              {mm}:{ss}
            </div>
          </div>
        </div>

        <div className="result-score-bar">
          <div>
            <span className="hud-label">FINAL SCORE</span>
            <div className="score-big">{result.score}</div>
          </div>
        </div>

        <div className="briefing-ftr">
          <button type="button" className="hud-btn" onClick={onQuit}>
            QUIT TO TITLE
          </button>
          <button type="button" className="hud-btn active" onClick={onRetry}>
            RETRY
          </button>
        </div>
      </div>
    </div>
  );
};
