import React from 'react';
import {
  DEFAULT_SETTINGS,
  FLIGHT_MODE_LABELS,
  HINT_TIER_LABELS,
  type AppSettings,
  type FlightMode,
  type HintTier,
} from '../sim/protocol';

interface SettingsPanelProps {
  open: boolean;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
  onResetDefaults: () => void;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  open,
  settings,
  onChange,
  onClose,
  onResetDefaults,
}) => {
  if (!open) return null;

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="settings-hdr">
          <h2>FLIGHT SETTINGS &amp; CONTROLS</h2>
          <button type="button" className="hud-btn" onClick={onClose}>
            CLOSE [ESC]
          </button>
        </div>

        <div className="settings-grid">
          <section className="settings-section">
            <h3>CAMERA</h3>
            <label className="field">
              <div className="field-row">
                <span>FPV Uptilt</span>
                <span>{settings.cameraUptiltDeg} deg</span>
              </div>
              <input
                type="range"
                min={0}
                max={55}
                step={1}
                value={settings.cameraUptiltDeg}
                onChange={(e) => update('cameraUptiltDeg', Number(e.target.value))}
              />
            </label>

            <label className="field">
              <div className="field-row">
                <span>Base FOV</span>
                <span>{settings.fovDeg} deg</span>
              </div>
              <input
                type="range"
                min={70}
                max={130}
                step={1}
                value={settings.fovDeg}
                onChange={(e) => update('fovDeg', Number(e.target.value))}
              />
            </label>

            <h3>FLIGHT MODE</h3>
            <div className="mode-btn-group">
              {([0, 1, 2] as FlightMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`hud-btn ${settings.mode === m ? 'active' : ''}`}
                  onClick={() => update('mode', m)}
                >
                  [{m + 1}] {FLIGHT_MODE_LABELS[m]}
                </button>
              ))}
            </div>

            <h3 style={{ marginTop: 12 }}>NAVIGATION HINT TIER</h3>
            <div className="mode-btn-group">
              {(['off', 'circle', 'circle_line'] as HintTier[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`hud-btn ${settings.hintTier === t ? 'active' : ''}`}
                  onClick={() => update('hintTier', t)}
                >
                  {HINT_TIER_LABELS[t]}
                </button>
              ))}
            </div>
          </section>

          <section className="settings-section">
            <h3>RATES &amp; EXPO</h3>
            <label className="field">
              <div className="field-row">
                <span>RC Rate</span>
                <span>{settings.rcRate.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.4}
                max={2.2}
                step={0.05}
                value={settings.rcRate}
                onChange={(e) => update('rcRate', Number(e.target.value))}
              />
            </label>

            <label className="field">
              <div className="field-row">
                <span>Super Rate</span>
                <span>{settings.superRate.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.9}
                step={0.05}
                value={settings.superRate}
                onChange={(e) => update('superRate', Number(e.target.value))}
              />
            </label>

            <label className="field">
              <div className="field-row">
                <span>Stick &amp; Throttle Expo</span>
                <span>{settings.expo.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.8}
                step={0.05}
                value={settings.expo}
                onChange={(e) => update('expo', Number(e.target.value))}
              />
            </label>

            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={settings.gamepadCenterHover}
                onChange={(e) => update('gamepadCenterHover', e.target.checked)}
              />
              <span>Gamepad throttle center = 0.5 hover</span>
            </label>

            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={settings.minimapRotating}
                onChange={(e) => update('minimapRotating', e.target.checked)}
              />
              <span>Rotating minimap (heading-up)</span>
            </label>

            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={settings.audioMuted}
                onChange={(e) => update('audioMuted', e.target.checked)}
              />
              <span>Mute proximity ping audio</span>
            </label>
          </section>
        </div>

        <section className="settings-help">
          <h3>KEYBINDINGS &amp; GAMEPAD (MODE 2)</h3>
          <div className="help-cols">
            <div>
              <div><strong>W / S</strong> or <strong>Up / Down</strong>: Pitch forward / back</div>
              <div><strong>A / D</strong>: Roll left / right</div>
              <div><strong>Q / E</strong> or <strong>Left / Right</strong>: Yaw left / right</div>
              <div><strong>Space / Shift</strong>: Throttle up / down (0.5 hover center)</div>
            </div>
            <div>
              <div><strong>1 / 2 / 3</strong>: Angle / GPS-Assist / Acro mode</div>
              <div><strong>C</strong>: Cycle camera (FPV / Chase / Map)</div>
              <div><strong>R</strong>: Reset drone to launch pad</div>
              <div><strong>Tab / Esc</strong>: Toggle this panel</div>
            </div>
          </div>
          <div className="help-note">
            Gamepad Mode 2: Left stick = Throttle/Yaw, Right stick = Pitch/Roll (5% deadzone + expo).
            Defaults: Uptilt {DEFAULT_SETTINGS.cameraUptiltDeg} deg, FOV {DEFAULT_SETTINGS.fovDeg} deg.
          </div>
        </section>

        <div className="settings-ftr">
          <button type="button" className="hud-btn" onClick={onResetDefaults}>
            RESTORE DEFAULTS
          </button>
        </div>
      </div>
    </div>
  );
};
