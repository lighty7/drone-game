import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_KEYBINDS,
  DEFAULT_SETTINGS,
  FLIGHT_MODE_LABELS,
  HINT_MULTIPLIERS,
  HINT_TIER_LABELS,
  KEY_ACTION_LABELS,
  KEY_ACTION_ORDER,
  formatKeyCode,
  type AppSettings,
  type FlightMode,
  type GraphicsPreset,
  type HintTier,
  type KeyAction,
} from '../sim/protocol';

export type SettingsTab =
  | 'controls'
  | 'handling'
  | 'camera'
  | 'graphics'
  | 'audio'
  | 'navigation';

interface SettingsPanelProps {
  open: boolean;
  initialTab?: SettingsTab;
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
  onResetDefaults: () => void;
  gyroStatus?: 'off' | 'pending' | 'live' | 'unavailable' | 'denied';
  onGyroRecalibrate?: () => void;
  onCaptureKeyChange?: (capturing: boolean) => void;
  onClickBlip?: () => void;
  onBackBlip?: () => void;
}

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'controls', label: 'Controls' },
  { id: 'handling', label: 'Handling' },
  { id: 'camera', label: 'Camera' },
  { id: 'graphics', label: 'Graphics' },
  { id: 'audio', label: 'Audio' },
  { id: 'navigation', label: 'Navigation' },
];

const GRAPHICS_PRESETS: Array<{
  id: GraphicsPreset;
  label: string;
  desc: string;
  pixelRatioCap: number;
  fogDistanceM: number;
}> = [
  {
    id: 'low',
    label: 'LOW',
    desc: 'No post, single follow-drone shadow, simple terrain, render scale 1x',
    pixelRatioCap: 1.0,
    fogDistanceM: 450,
  },
  {
    id: 'medium',
    label: 'MEDIUM',
    desc: 'Cascaded shadows, layered terrain, wind; no post-processing',
    pixelRatioCap: 1.5,
    fogDistanceM: 700,
  },
  {
    id: 'high',
    label: 'HIGH',
    desc: '4-cascade shadows, bloom, SMAA, AgX grading, full terrain detail',
    pixelRatioCap: 2.0,
    fogDistanceM: 950,
  },
];

const NAV_TIER_DETAILS: Record<HintTier, string> = {
  off: 'No search circle or bearing line. Rely on landmarks and compass heading.',
  circle: 'Shows fuzzy 80-150 m search zone on minimap/map and compass zone bearing.',
  circle_line: 'Shows search circle plus exact bearing line to the active pad.',
};

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  open,
  initialTab = 'controls',
  settings,
  onChange,
  onClose,
  onResetDefaults,
  gyroStatus = 'off',
  onGyroRecalibrate,
  onCaptureKeyChange,
  onClickBlip,
  onBackBlip,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [rebindingAction, setRebindingAction] = useState<KeyAction | null>(null);
  const captureCbRef = useRef(onCaptureKeyChange);
  captureCbRef.current = onCaptureKeyChange;

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setRebindingAction(null);
    } else {
      setRebindingAction(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    captureCbRef.current?.(open && rebindingAction !== null);
    return () => captureCbRef.current?.(false);
  }, [open, rebindingAction]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (rebindingAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Escape') {
          onBackBlip?.();
          setRebindingAction(null);
          return;
        }
        // Swap if another action already uses this key so bindings stay unique
        const prevCode = settings.keybinds[rebindingAction];
        const nextBinds = { ...settings.keybinds };
        for (const action of KEY_ACTION_ORDER) {
          if (action !== rebindingAction && nextBinds[action] === e.code) {
            nextBinds[action] = prevCode;
          }
        }
        nextBinds[rebindingAction] = e.code;
        onClickBlip?.();
        onChange({ ...settings, keybinds: nextBinds });
        setRebindingAction(null);
        return;
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onBackBlip?.();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, rebindingAction, settings, onChange, onClose, onClickBlip, onBackBlip]);

  if (!open) return null;

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  const applyPreset = (preset: GraphicsPreset) => {
    const spec = GRAPHICS_PRESETS.find((p) => p.id === preset);
    if (!spec) return;
    onClickBlip?.();
    onChange({
      ...settings,
      graphicsPreset: preset,
      pixelRatioCap: spec.pixelRatioCap,
      fogDistanceM: spec.fogDistanceM,
    });
  };

  return (
    <div
      className="settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={() => {
        if (!rebindingAction) {
          onBackBlip?.();
          onClose();
        }
      }}
    >
      <div className="settings-modal screen-fade" onClick={(e) => e.stopPropagation()}>
        <div className="settings-hdr">
          <div>
            <h2>SETTINGS</h2>
            <div className="board-sub">PERSISTED TO LOCAL STORAGE</div>
          </div>
          <button
            type="button"
            className="hud-btn"
            onClick={() => {
              onBackBlip?.();
              onClose();
            }}
          >
            CLOSE [ESC]
          </button>
        </div>

        <div className="settings-tabs" role="tablist" aria-label="Settings Categories">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`settings-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => {
                onClickBlip?.();
                setRebindingAction(null);
                setActiveTab(tab.id);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="settings-body">
          {activeTab === 'controls' && (
            <div className="settings-tab-pane">
              <div className="settings-split">
                <section className="settings-section">
                  <div className="section-hdr-row">
                    <h3>KEY REBINDING</h3>
                    <button
                      type="button"
                      className="hud-btn"
                      onClick={() => {
                        onClickBlip?.();
                        setRebindingAction(null);
                        update('keybinds', { ...DEFAULT_KEYBINDS });
                      }}
                    >
                      RESET KEYS
                    </button>
                  </div>
                  <div className="rebind-list">
                    {KEY_ACTION_ORDER.map((action) => {
                      const listening = rebindingAction === action;
                      return (
                        <div key={action} className="rebind-row">
                          <span className="rebind-label">{KEY_ACTION_LABELS[action]}</span>
                          <button
                            type="button"
                            className={`hud-btn rebind-btn ${listening ? 'active' : ''}`}
                            onClick={() => {
                              onClickBlip?.();
                              setRebindingAction(listening ? null : action);
                            }}
                          >
                            {listening ? 'PRESS KEY...' : formatKeyCode(settings.keybinds[action])}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <div className="help-note">
                    Click a binding then press any key. Press ESC to cancel. Duplicate keys swap
                    automatically.
                  </div>
                </section>

                <section className="settings-section">
                  <h3>GAMEPAD (MODE 2)</h3>
                  <label className="field">
                    <div className="field-row">
                      <span>Stick Deadzone</span>
                      <span>{(settings.gamepadDeadzone * 100).toFixed(0)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.25}
                      step={0.01}
                      value={settings.gamepadDeadzone}
                      onChange={(e) => update('gamepadDeadzone', Number(e.target.value))}
                    />
                  </label>

                  <label className="field">
                    <div className="field-row">
                      <span>Gamepad Expo</span>
                      <span>{settings.gamepadExpo.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.05}
                      value={settings.gamepadExpo}
                      onChange={(e) => update('gamepadExpo', Number(e.target.value))}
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

                  <label className="field" style={{ marginTop: 12 }}>
                    <div className="field-row">
                      <span>On-screen touch controls</span>
                    </div>
                    <select
                      value={settings.touchControls}
                      onChange={(e) =>
                        update('touchControls', e.target.value as 'auto' | 'on' | 'off')
                      }
                    >
                      <option value="auto">Auto (touch devices)</option>
                      <option value="on">Always on</option>
                      <option value="off">Off</option>
                    </select>
                  </label>

                  <label className="field" style={{ marginTop: 12 }}>
                    <div className="field-row">
                      <span>Turn assist (roll also turns the nose)</span>
                    </div>
                    <select
                      value={String(settings.turnAssist)}
                      onChange={(e) => update('turnAssist', Number(e.target.value))}
                    >
                      <option value="0">Off</option>
                      <option value="0.4">Low</option>
                      <option value="0.7">Normal</option>
                      <option value="1">High</option>
                    </select>
                  </label>

                  <h4 style={{ marginTop: 16 }}>GYRO STEERING (touch)</h4>
                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      checked={settings.gyroEnabled}
                      onChange={(e) => update('gyroEnabled', e.target.checked)}
                    />
                    <span>Tilt device to pitch / roll (replaces right stick)</span>
                  </label>
                  {settings.gyroEnabled && (
                    <>
                      <label className="field">
                        <div className="field-row">
                          <span>Gyro Sensitivity</span>
                          <span>{settings.gyroSensitivity.toFixed(2)}x</span>
                        </div>
                        <input
                          type="range"
                          min={0.3}
                          max={3}
                          step={0.05}
                          value={settings.gyroSensitivity}
                          onChange={(e) => update('gyroSensitivity', Number(e.target.value))}
                        />
                      </label>
                      <label className="field">
                        <div className="field-row">
                          <span>Gyro Deadzone</span>
                          <span>{(settings.gyroDeadzone * 100).toFixed(0)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={0.3}
                          step={0.01}
                          value={settings.gyroDeadzone}
                          onChange={(e) => update('gyroDeadzone', Number(e.target.value))}
                        />
                      </label>
                      <label className="field">
                        <div className="field-row">
                          <span>Gyro Smoothing</span>
                          <span>{settings.gyroSmoothing.toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={settings.gyroSmoothing}
                          onChange={(e) => update('gyroSmoothing', Number(e.target.value))}
                        />
                      </label>
                      <label className="checkbox-field">
                        <input
                          type="checkbox"
                          checked={settings.gyroInvertPitch}
                          onChange={(e) => update('gyroInvertPitch', e.target.checked)}
                        />
                        <span>Invert gyro pitch</span>
                      </label>
                      <button
                        type="button"
                        className="hud-btn"
                        onClick={() => onGyroRecalibrate?.()}
                      >
                        RECALIBRATE (hold neutral, then tap)
                      </button>
                      <div className="help-note">
                        Gyro runs only while on-screen touch controls are visible. Hold the device
                        in a comfortable pose and use Recalibrate to set neutral.
                        {typeof window !== 'undefined' && !('DeviceOrientationEvent' in window)
                          ? ' No motion sensor detected.'
                          : ''}
                        {gyroStatus === 'unavailable' ? ' Motion sensor unavailable.' : ''}
                        {gyroStatus === 'denied' ? ' Motion permission denied.' : ''}
                      </div>
                    </>
                  )}

                  <div className="help-note" style={{ marginTop: 12 }}>
                    Mode 2 Sticks: Left = Throttle / Yaw, Right = Pitch / Roll. D-pad + A/B
                    navigate menus.
                  </div>
                </section>
              </div>
            </div>
          )}

          {activeTab === 'handling' && (
            <div className="settings-tab-pane">
              <section className="settings-section">
                <h3>DEFAULT FLIGHT MODE</h3>
                <div className="mode-btn-group">
                  {([0, 1, 2] as FlightMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`hud-btn ${settings.mode === m ? 'active' : ''}`}
                      onClick={() => {
                        onClickBlip?.();
                        update('mode', m);
                      }}
                    >
                      [{m + 1}] {FLIGHT_MODE_LABELS[m]}
                    </button>
                  ))}
                </div>
              </section>

              <div className="settings-grid">
                <section className="settings-section">
                  <h3>ACRO &amp; YAW RATES</h3>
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
                </section>

                <section className="settings-section">
                  <h3>STICK RESPONSE</h3>
                  <label className="field">
                    <div className="field-row">
                      <span>Keyboard &amp; Throttle Expo</span>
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

                  <label className="field">
                    <div className="field-row">
                      <span>Keyboard Smoothing</span>
                      <span>
                        {settings.keyboardSmoothing <= 0.05
                          ? 'INSTANT'
                          : `${settings.keyboardSmoothing.toFixed(2)}x`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.0}
                      step={0.05}
                      value={settings.keyboardSmoothing}
                      onChange={(e) => update('keyboardSmoothing', Number(e.target.value))}
                    />
                  </label>
                </section>
              </div>
            </div>
          )}

          {activeTab === 'camera' && (
            <div className="settings-tab-pane">
              <div className="settings-grid">
                <section className="settings-section">
                  <h3>FPV LENS &amp; MOUNT</h3>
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
                </section>

                <section className="settings-section">
                  <h3>DYNAMIC SPEED FOV</h3>
                  <label className="checkbox-field" style={{ marginBottom: 12 }}>
                    <input
                      type="checkbox"
                      checked={settings.speedFovEnabled}
                      onChange={(e) => update('speedFovEnabled', e.target.checked)}
                    />
                    <span>Enable speed-scaled FPV FOV boost</span>
                  </label>

                  <label className="field">
                    <div className="field-row">
                      <span>Max Speed FOV Boost</span>
                      <span>+{settings.speedFovMaxDeg} deg</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={28}
                      step={1}
                      disabled={!settings.speedFovEnabled}
                      value={settings.speedFovMaxDeg}
                      onChange={(e) => update('speedFovMaxDeg', Number(e.target.value))}
                    />
                  </label>
                  <div className="help-note">
                    Defaults: {DEFAULT_SETTINGS.cameraUptiltDeg} deg uptilt,{' '}
                    {DEFAULT_SETTINGS.fovDeg} deg FOV, +{DEFAULT_SETTINGS.speedFovMaxDeg} deg max
                    speed boost.
                  </div>
                </section>
              </div>
            </div>
          )}

          {activeTab === 'graphics' && (
            <div className="settings-tab-pane">
              <section className="settings-section">
                <h3>QUALITY PRESET (STORED FOR UPCOMING RENDER PASSES)</h3>
                <div className="option-cards">
                  {GRAPHICS_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`option-card ${settings.graphicsPreset === preset.id ? 'active' : ''}`}
                      onClick={() => applyPreset(preset.id)}
                    >
                      <div className="option-card-title">{preset.label}</div>
                      <div className="option-card-desc">{preset.desc}</div>
                    </button>
                  ))}
                </div>
              </section>

              <div className="settings-grid">
                <section className="settings-section">
                  <h3>RENDER RESOLUTION</h3>
                  <label className="field">
                    <div className="field-row">
                      <span>Pixel Ratio Cap</span>
                      <span>{settings.pixelRatioCap.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={2.0}
                      step={0.25}
                      value={settings.pixelRatioCap}
                      onChange={(e) => update('pixelRatioCap', Number(e.target.value))}
                    />
                  </label>
                </section>

                <section className="settings-section">
                  <h3>ATMOSPHERE</h3>
                  <label className="field">
                    <div className="field-row">
                      <span>Fog Distance</span>
                      <span>{settings.fogDistanceM} m</span>
                    </div>
                    <input
                      type="range"
                      min={350}
                      max={1400}
                      step={50}
                      value={settings.fogDistanceM}
                      onChange={(e) => update('fogDistanceM', Number(e.target.value))}
                    />
                  </label>
                </section>
              </div>
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="settings-tab-pane">
              <div className="settings-grid">
                <section className="settings-section">
                  <h3>LEVELS</h3>
                  <label className="field">
                    <div className="field-row">
                      <span>Master Volume</span>
                      <span>{Math.round(settings.masterVolume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={settings.masterVolume}
                      onChange={(e) => update('masterVolume', Number(e.target.value))}
                    />
                  </label>

                  <label className="field">
                    <div className="field-row">
                      <span>Effects Volume (Pings &amp; UI)</span>
                      <span>{Math.round(settings.effectsVolume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={settings.effectsVolume}
                      onChange={(e) => update('effectsVolume', Number(e.target.value))}
                    />
                  </label>
                </section>

                <section className="settings-section">
                  <h3>MUTE</h3>
                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      checked={settings.audioMuted}
                      onChange={(e) => update('audioMuted', e.target.checked)}
                    />
                    <span>Mute all audio (menu ambient, UI blips, proximity pings)</span>
                  </label>
                  <div className="help-note" style={{ marginTop: 10 }}>
                    Menu standby hum and wind fade out automatically during flight.
                  </div>
                </section>
              </div>
            </div>
          )}

          {activeTab === 'navigation' && (
            <div className="settings-tab-pane">
              <section className="settings-section">
                <h3>NAVIGATION HINT TIER &amp; SCORE MULTIPLIER</h3>
                <div className="option-cards">
                  {(['off', 'circle', 'circle_line'] as HintTier[]).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      className={`option-card ${settings.hintTier === tier ? 'active' : ''}`}
                      onClick={() => {
                        onClickBlip?.();
                        update('hintTier', tier);
                      }}
                    >
                      <div className="option-card-title">
                        {HINT_TIER_LABELS[tier]}
                      </div>
                      <div className="option-card-desc">
                        Multiplier: {HINT_MULTIPLIERS[tier].toFixed(1)}x | {NAV_TIER_DETAILS[tier]}
                      </div>
                    </button>
                  ))}
                </div>
              </section>

              <section className="settings-section" style={{ marginTop: 12 }}>
                <h3>MINIMAP</h3>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={settings.minimapRotating}
                    onChange={(e) => update('minimapRotating', e.target.checked)}
                  />
                  <span>Rotating minimap (heading-up)</span>
                </label>
              </section>
            </div>
          )}
        </div>

        <div className="settings-ftr">
          <button
            type="button"
            className="hud-btn"
            onClick={() => {
              onClickBlip?.();
              onResetDefaults();
            }}
          >
            RESTORE DEFAULTS
          </button>
        </div>
      </div>
    </div>
  );
};
