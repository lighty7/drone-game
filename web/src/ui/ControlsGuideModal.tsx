import React, { useEffect } from 'react';
import {
  KEY_ACTION_LABELS,
  KEY_ACTION_ORDER,
  formatKeyCode,
  type KeyBindings,
} from '../sim/protocol';

interface ControlsGuideModalProps {
  open: boolean;
  keybinds: KeyBindings;
  onClose: () => void;
  onOpenRebind?: () => void;
  onClickBlip: () => void;
  onBackBlip: () => void;
}

export const ControlsGuideModal: React.FC<ControlsGuideModalProps> = ({
  open,
  keybinds,
  onClose,
  onOpenRebind,
  onClickBlip,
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
      aria-label="Controls and How to Play"
      onClick={() => {
        onBackBlip();
        onClose();
      }}
    >
      <div className="guide-modal screen-fade" onClick={(e) => e.stopPropagation()}>
        <div className="settings-hdr">
          <div>
            <h2>CONTROLS &amp; HOW TO PLAY</h2>
            <div className="board-sub">FLIGHT MANUAL | NAVIGATION AIDS | PAYLOAD HANDLING</div>
          </div>
          <div className="board-hdr-actions">
            {onOpenRebind && (
              <button
                type="button"
                className="hud-btn active"
                onClick={() => {
                  onClickBlip();
                  onOpenRebind();
                }}
              >
                REBIND KEYS
              </button>
            )}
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
        </div>

        <div className="guide-grid">
          <section className="guide-section">
            <h3>KEYBOARD BINDINGS</h3>
            <div className="key-table">
              {KEY_ACTION_ORDER.map((action) => (
                <div key={action} className="key-table-row">
                  <span className="key-action-name">{KEY_ACTION_LABELS[action]}</span>
                  <kbd className="key-cap">{formatKeyCode(keybinds[action])}</kbd>
                </div>
              ))}
            </div>
            <div className="help-note">
              Gamepad Mode 2: Left Stick = Throttle / Yaw, Right Stick = Pitch / Roll, Y = Cycle
              Camera, Select = Reset, Start = Pause.
            </div>
            <div className="help-note">
              COMBAT: Gun = F / left mouse / gamepad R2 / touch FIRE. Missile = G / gamepad L2 or R1
              / touch MSL (keep the crosshair on an enemy for 1.5 s to lock). Flare = V / gamepad B /
              touch FLARE (breaks incoming missile locks). Aim follows the FPV camera axis.
            </div>
          </section>

          <div className="guide-col-right">
            <section className="guide-section">
              <h3>FLIGHT MODES</h3>
              <div className="guide-cards">
                <div className="guide-card">
                  <div className="guide-card-title">[1] ANGLE MODE</div>
                  <p>
                    Self-levels when sticks return to center (40 deg max tilt). Mid-throttle (50%)
                    holds hover for the current payload mass. Reliable for tight pads and urban gaps.
                  </p>
                </div>
                <div className="guide-card">
                  <div className="guide-card-title">[2] GPS-ASSIST</div>
                  <p>
                    Sticks command velocity with position and altitude hold when centered. Best for
                    searching tree lines and making controlled vertical touchdowns.
                  </p>
                </div>
                <div className="guide-card">
                  <div className="guide-card-title">[3] ACRO (RATE)</div>
                  <p>
                    Direct angular rate control with no auto-leveling and quadratic throttle curve.
                    Delivers maximum speed and diving agility for experienced FPV pilots.
                  </p>
                </div>
              </div>
            </section>

            <section className="guide-section">
              <h3>NAVIGATION AIDS</h3>
              <div className="guide-cards">
                <div className="guide-card">
                  <div className="guide-card-title">SEARCH CIRCLE</div>
                  <p>
                    Dashed zone on the minimap and Map camera [C] showing an 80-150 m region. The
                    pad lies inside the circle, not necessarily at its center.
                  </p>
                </div>
                <div className="guide-card">
                  <div className="guide-card-title">COMPASS STRIP</div>
                  <p>
                    Top heading tape marks cardinal bearings and an amber caret toward the search
                    zone (or exact pad in Circle + Bearing tier, with lower payout multiplier).
                  </p>
                </div>
                <div className="guide-card">
                  <div className="guide-card-title">LANDING BEACON &amp; PING</div>
                  <p>
                    Within 60 m of the active pad, a pulsing vertical light beam and pad ring appear.
                    Proximity ping cadence rises as you close distance.
                  </p>
                </div>
              </div>
            </section>

            <section className="guide-section">
              <h3>ENERGY &amp; FRAGILE PAYLOADS</h3>
              <ul className="guide-tips">
                <li>
                  Heavier cargo raises hover throttle and power draw (W). Cruise smoothly and avoid
                  excessive full-throttle climbs to preserve battery Wh.
                </li>
                <li>
                  Fragile contracts fail immediately if loaded impact speed or hull damage exceeds
                  briefing limits. Flare early before touchdown.
                </li>
                <li>
                  Touch down inside the 4 m pad ring below 1.5 m/s and hold for 1.5 s to load or
                  release cargo. Keep clear of lake water.
                </li>
              </ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
