import React from 'react';
import { HINT_TIER_LABELS } from '../sim/protocol';
import type { ContractResult } from '../game/contracts';

interface ResultScreenProps {
  open: boolean;
  result: ContractResult | null;
  onRetry: () => void;
  onBackToBoard: () => void;
}

export const ResultScreen: React.FC<ResultScreenProps> = ({
  open,
  result,
  onRetry,
  onBackToBoard,
}) => {
  if (!open || !result) return null;

  const isSuccess = result.outcome === 'DELIVERED';

  const handleExportJson = () => {
    const json = JSON.stringify(result, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flight-result-${result.contractId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop">
      <div className="result-modal screen-fade">
        <div className="settings-hdr">
          <div>
            <h2 className={isSuccess ? 'text-ok' : 'text-danger'}>
              {isSuccess ? 'CONTRACT DELIVERED' : 'CONTRACT FAILED'}
            </h2>
            <div className="board-sub">
              {result.contractTitle} ({result.contractId}) | SEED {result.worldSeed}
            </div>
          </div>
          <span className={`outcome-badge ${isSuccess ? 'ok' : 'fail'}`}>{result.outcome}</span>
        </div>

        {!isSuccess && result.failureReason && (
          <div className="result-failure-banner">FAILURE CAUSE: {result.failureReason}</div>
        )}

        <div className="result-grid">
          <div className="spec-box">
            <span className="hud-label">FLIGHT TIME</span>
            <div className="spec-val">
              {result.timeSec.toFixed(1)} s / {result.deadlineSec} s
            </div>
          </div>
          <div className="spec-box">
            <span className="hud-label">ENERGY USED</span>
            <div className="spec-val">{result.energyUsedWh.toFixed(2)} Wh</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">HULL DAMAGE</span>
            <div className="spec-val">{result.damagePct.toFixed(1)}%</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">SMOOTHNESS (INPUT RMS)</span>
            <div className="spec-val">{result.smoothnessRms.toFixed(4)}</div>
          </div>
          <div className="spec-box">
            <span className="hud-label">PICKUP ACCURACY</span>
            <div className="spec-val">
              {result.pickupAccuracyM !== null ? `${result.pickupAccuracyM.toFixed(2)} m` : '--'}
            </div>
          </div>
          <div className="spec-box">
            <span className="hud-label">DELIVERY ACCURACY</span>
            <div className="spec-val">
              {result.deliveryAccuracyM !== null ? `${result.deliveryAccuracyM.toFixed(2)} m` : '--'}
            </div>
          </div>
          <div className="spec-box">
            <span className="hud-label">LANDING ACCURACY (AVG)</span>
            <div className="spec-val">
              {result.landingAccuracyM !== null ? `${result.landingAccuracyM.toFixed(2)} m` : '--'}
            </div>
          </div>
          <div className="spec-box">
            <span className="hud-label">HINT MULTIPLIER</span>
            <div className="spec-val">
              {result.hintMultiplier.toFixed(1)}x ({HINT_TIER_LABELS[result.hintTier]})
            </div>
          </div>
        </div>

        <div className="result-score-bar">
          <div>
            <span className="hud-label">FINAL SCORE</span>
            <div className="score-big">{result.finalScore}</div>
          </div>
          <div>
            <span className="hud-label">PAYOUT</span>
            <div className="score-big pay-val">${result.payoutCredits}</div>
          </div>
        </div>

        <div className="briefing-ftr">
          <button type="button" className="hud-btn" onClick={handleExportJson}>
            EXPORT RESULT JSON
          </button>
          <button type="button" className="hud-btn" onClick={onRetry}>
            RETRY CONTRACT
          </button>
          <button type="button" className="hud-btn active" onClick={onBackToBoard}>
            CONTRACT BOARD
          </button>
        </div>
      </div>
    </div>
  );
};
