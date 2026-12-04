import React, { useEffect, useState } from 'react';
import {
  HINT_MULTIPLIERS,
  HINT_TIER_LABELS,
  type HintTier,
} from '../sim/protocol';
import { formatDistanceBand, type ContractSpec } from '../game/contracts';
import type { WorldMeta } from '../game/world';

interface ContractBoardProps {
  open: boolean;
  worldMeta: WorldMeta | null;
  contracts: ContractSpec[];
  hintTier: HintTier;
  onSelectContract: (contract: ContractSpec) => void;
  onRefreshContracts: () => void;
  onRegenerateWorld: (nextSeed: number) => void;
  onHintTierChange: (tier: HintTier) => void;
  onOpenSettings: () => void;
  onFreeFlight: () => void;
  onBackToTitle?: () => void;
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ContractBoard: React.FC<ContractBoardProps> = ({
  open,
  worldMeta,
  contracts,
  hintTier,
  onSelectContract,
  onRefreshContracts,
  onRegenerateWorld,
  onHintTierChange,
  onOpenSettings,
  onFreeFlight,
  onBackToTitle,
}) => {
  const [seedDraft, setSeedDraft] = useState<string>(String(worldMeta?.seed ?? 1337));

  useEffect(() => {
    if (worldMeta?.seed) {
      setSeedDraft(String(worldMeta.seed));
    }
  }, [worldMeta?.seed]);

  useEffect(() => {
    if (!open || !onBackToTitle) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToTitle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onBackToTitle]);

  if (!open) return null;

  const handleSeedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(seedDraft, 10);
    const nextSeed = Number.isFinite(parsed) && parsed > 0 ? parsed : 1337;
    setSeedDraft(String(nextSeed));
    onRegenerateWorld(nextSeed);
  };

  const handleRandomSeed = () => {
    const nextSeed = Math.floor(1000 + Math.random() * 90000);
    setSeedDraft(String(nextSeed));
    onRegenerateWorld(nextSeed);
  };

  return (
    <div className="modal-backdrop">
      <div className="board-modal screen-fade">
        <div className="settings-hdr">
          <div>
            <h2>DISPATCH CONTRACT BOARD</h2>
            {worldMeta && (
              <div className="board-sub">
                SECTOR SEED {worldMeta.seed} | TOWN: {worldMeta.town.buildingCount} BLDGS | LAKE BASIN |{' '}
                {worldMeta.forestPatches.length} FOREST PATCHES | {worldMeta.pads.length} PADS
              </div>
            )}
          </div>
          <div className="board-hdr-actions">
            {onBackToTitle && (
              <button type="button" className="hud-btn" onClick={onBackToTitle}>
                TITLE [ESC]
              </button>
            )}
            <button type="button" className="hud-btn" onClick={onOpenSettings}>
              SETTINGS [TAB]
            </button>
            <button type="button" className="hud-btn" onClick={onFreeFlight}>
              FREE FLIGHT
            </button>
          </div>
        </div>

        <div className="board-toolbar">
          <form className="seed-form" onSubmit={handleSeedSubmit}>
            <label className="hud-label" htmlFor="seed-input">
              SEED
            </label>
            <input
              id="seed-input"
              type="number"
              min={1}
              max={9999999}
              value={seedDraft}
              onChange={(e) => setSeedDraft(e.target.value)}
              className="seed-input"
            />
            <button type="submit" className="hud-btn">
              LOAD SEED
            </button>
            <button type="button" className="hud-btn" onClick={handleRandomSeed}>
              RANDOM WORLD
            </button>
          </form>

          <div className="board-hints">
            <span className="hud-label">NAV AID TIER:</span>
            {(['off', 'circle', 'circle_line'] as HintTier[]).map((t) => (
              <button
                key={t}
                type="button"
                className={`hud-btn ${hintTier === t ? 'active' : ''}`}
                onClick={() => onHintTierChange(t)}
              >
                {HINT_TIER_LABELS[t]}
              </button>
            ))}
            <button type="button" className="hud-btn" onClick={onRefreshContracts}>
              REROLL 3 CONTRACTS
            </button>
          </div>
        </div>

        <div className="contract-grid">
          {contracts.map((c) => (
            <div key={c.id} className="contract-card">
              <div className="contract-card-hdr">
                <div>
                  <div className="contract-title">{c.title}</div>
                  <div className="contract-cargo">{c.cargoName}</div>
                </div>
                <span className={`frag-badge frag-${c.fragility.tier.toLowerCase()}`}>
                  {c.fragility.tier}
                </span>
              </div>

              <div className="contract-route">
                <div className="route-row">
                  <span className="hud-label">PICKUP</span>
                  <span className="route-val">{c.pickupPad.name}</span>
                  <span className="route-hint">{c.pickupPad.landmarkHint}</span>
                </div>
                <div className="route-row">
                  <span className="hud-label">DELIVER</span>
                  <span className="route-val">{c.deliveryPad.name}</span>
                  <span className="route-hint">{c.deliveryPad.landmarkHint}</span>
                </div>
              </div>

              <div className="contract-stats">
                <div>
                  <span className="hud-label">LEG DIST</span>
                  <div>{formatDistanceBand(c.routeDistM)}</div>
                </div>
                <div>
                  <span className="hud-label">PAYLOAD</span>
                  <div>{c.payloadMassKg.toFixed(1)} kg</div>
                </div>
                <div>
                  <span className="hud-label">DEADLINE</span>
                  <div>{formatSec(c.deadlineSec)}</div>
                </div>
                <div>
                  <span className="hud-label">FRAGILITY</span>
                  <div>
                    &lt;{c.fragility.maxImpactSpeedMs.toFixed(1)} m/s | &lt;{c.fragility.maxDamagePct}% dmg
                  </div>
                </div>
              </div>

              <div className="contract-card-ftr">
                <div className="contract-pay">
                  <span className="hud-label">PAYOUT ({HINT_MULTIPLIERS[hintTier]}x)</span>
                  <span className="pay-val">
                    ${Math.round(c.payCredits * HINT_MULTIPLIERS[hintTier])}
                  </span>
                </div>
                <button
                  type="button"
                  className="hud-btn active"
                  onClick={() => onSelectContract(c)}
                >
                  BRIEFING
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
