import React from 'react';
import {
  HINT_MULTIPLIERS,
  HINT_TIER_LABELS,
  type HintTier,
} from '../sim/protocol';
import {
  PAD_CAPTURE_RADIUS_M,
  PAD_HOLD_REQUIRED_S,
  PAD_MAX_SPEED_MS,
  formatDistanceBand,
  type ContractSpec,
} from '../game/contracts';

interface BriefingModalProps {
  open: boolean;
  contract: ContractSpec | null;
  hintTier: HintTier;
  onStart: () => void;
  onBack: () => void;
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const BriefingModal: React.FC<BriefingModalProps> = ({
  open,
  contract,
  hintTier,
  onStart,
  onBack,
}) => {
  if (!open || !contract) return null;

  return (
    <div className="modal-backdrop">
      <div className="briefing-modal screen-fade">
        <div className="settings-hdr">
          <div>
            <h2>MISSION BRIEFING: {contract.title}</h2>
            <div className="board-sub">
              CARGO: {contract.cargoName} | PAYLOAD MASS: {contract.payloadMassKg.toFixed(1)} kg
            </div>
          </div>
          <span className={`frag-badge frag-${contract.fragility.tier.toLowerCase()}`}>
            {contract.fragility.tier}
          </span>
        </div>

        <div className="briefing-steps">
          <div className="briefing-step">
            <span className="step-tag">LEG 1 - PICKUP</span>
            <div>
              Fly to <strong>{contract.pickupPad.name}</strong> ({contract.pickupPad.landmarkHint}).
              Land inside {PAD_CAPTURE_RADIUS_M.toFixed(0)} m pad radius at speed &lt;{' '}
              {PAD_MAX_SPEED_MS.toFixed(1)} m/s for {PAD_HOLD_REQUIRED_S.toFixed(1)} s to load cargo.
            </div>
          </div>
          <div className="briefing-step">
            <span className="step-tag">LEG 2 - DELIVERY</span>
            <div>
              Haul {contract.payloadMassKg.toFixed(1)} kg ({formatDistanceBand(contract.routeDistM)}) to{' '}
              <strong>{contract.deliveryPad.name}</strong> ({contract.deliveryPad.landmarkHint}). Hold on
              pad for {PAD_HOLD_REQUIRED_S.toFixed(1)} s to release cargo.
            </div>
          </div>
        </div>

        <div className="briefing-specs">
          <div className="spec-box">
            <span className="hud-label">DEADLINE</span>
            <div className="spec-val">{formatSec(contract.deadlineSec)}</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">MAX LOADED IMPACT</span>
            <div className="spec-val">{contract.fragility.maxImpactSpeedMs.toFixed(1)} m/s</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">MAX HULL DAMAGE</span>
            <div className="spec-val">{contract.fragility.maxDamagePct}%</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">NAV HINT TIER</span>
            <div className="spec-val">{HINT_TIER_LABELS[hintTier]}</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">EST. PAYOUT</span>
            <div className="spec-val pay-val">
              ${Math.round(contract.payCredits * HINT_MULTIPLIERS[hintTier])}
            </div>
          </div>
        </div>

        <div className="help-note">
          Failure triggers: crash, empty battery, missed deadline, landing on lake water, or exceeding
          fragility impact/damage limits. Landing beacon activates within 60 m of the pad.
        </div>

        <div className="briefing-ftr">
          <button type="button" className="hud-btn" onClick={onBack}>
            BACK TO BOARD
          </button>
          <button type="button" className="hud-btn active" onClick={onStart}>
            LAUNCH CONTRACT
          </button>
        </div>
      </div>
    </div>
  );
};
