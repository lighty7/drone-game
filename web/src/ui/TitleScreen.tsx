import React, { useMemo } from 'react';
import { useVerticalMenuNav } from '../input/menuNav';
import type { SimBackend } from '../sim/protocol';

interface TitleScreenProps {
  open: boolean;
  version: string;
  worldReady: boolean;
  loadingStage: string;
  seed: number;
  backend: SimBackend;
  audioMuted: boolean;
  onPlay: () => void;
  onFreeFlight: () => void;
  onCombat: () => void;
  onSettings: () => void;
  onControls: () => void;
  onCredits: () => void;
  onQuit: () => void;
  onToggleMute: () => void;
  onHoverBlip: () => void;
  onClickBlip: () => void;
  onLockedBlip: () => void;
  onUnlockAudio: () => void;
}

interface MenuEntry {
  id: 'play' | 'free_flight' | 'combat' | 'hangar' | 'settings' | 'controls' | 'credits' | 'quit';
  label: string;
  badge?: string;
  disabled?: boolean;
  summary: string;
}

const HANGAR_CATEGORIES = [
  {
    name: 'PROPULSION',
    detail: 'High-KV motors, thrust constant (k_t), response tau, RPM ceiling',
  },
  {
    name: 'BATTERY & POWER',
    detail: 'High-density LiPo packs (Wh), lower internal resistance (r_int)',
  },
  {
    name: 'AIRFRAME & AERO',
    detail: 'Ultralight carbon chassis, reduced drag area (cd_a), tuned inertia',
  },
  {
    name: 'AVIONICS & PAYLOAD',
    detail: 'Reinforced cargo mounts, optical nav assist, precision hover trim',
  },
];

export const TitleScreen: React.FC<TitleScreenProps> = ({
  open,
  version,
  worldReady,
  loadingStage,
  seed,
  backend,
  audioMuted,
  onPlay,
  onFreeFlight,
  onCombat,
  onSettings,
  onControls,
  onCredits,
  onQuit,
  onToggleMute,
  onHoverBlip,
  onClickBlip,
  onLockedBlip,
  onUnlockAudio,
}) => {
  const entries = useMemo<MenuEntry[]>(
    () => [
      {
        id: 'play',
        label: 'Play',
        summary: 'Open the dispatch contract board. Haul payloads across town, lake, and ridge pads.',
      },
      {
        id: 'free_flight',
        label: 'Free Flight',
        summary: 'No contract and no deadline. Customize forest density and time of day before launch.',
      },
      {
        id: 'combat',
        label: 'Combat',
        badge: backend === 'wasm' ? undefined : 'WASM ONLY',
        disabled: backend !== 'wasm',
        summary:
          'Armed drone arena. Gun, lock-on missiles and flares against hunters that chase you and couriers that flee.',
      },
      {
        id: 'hangar',
        label: 'Hangar',
        badge: 'COMING SOON',
        disabled: true,
        summary: 'Drone tuning and airframe upgrades are planned for an upcoming build.',
      },
      {
        id: 'settings',
        label: 'Settings',
        summary: 'Configure keybindings, rates, FPV camera, graphics, audio levels, and navigation aids.',
      },
      {
        id: 'controls',
        label: 'Controls & How to Play',
        summary: 'Flight keybindings, Mode 2 gamepad layout, flight modes, and fragile cargo tips.',
      },
      {
        id: 'credits',
        label: 'Credits',
        summary: 'Simulation engine, physics core, rendering stack, and asset attribution.',
      },
      {
        id: 'quit',
        label: 'Quit',
        summary: 'Return to the Drone Courier title screen.',
      },
    ],
    [backend],
  );

  const activateEntry = (idx: number) => {
    const item = entries[idx];
    if (!item) return;
    if (item.disabled) {
      onLockedBlip();
      return;
    }
    onClickBlip();
    switch (item.id) {
      case 'play':
        onPlay();
        break;
      case 'free_flight':
        onFreeFlight();
        break;
      case 'combat':
        onCombat();
        break;
      case 'settings':
        onSettings();
        break;
      case 'controls':
        onControls();
        break;
      case 'credits':
        onCredits();
        break;
      case 'quit':
        setSelectedIndex(0);
        onQuit();
        break;
    }
  };

  const { selectedIndex, setSelectedIndex } = useVerticalMenuNav({
    active: open,
    itemCount: entries.length,
    onActivate: activateEntry,
    onHover: onHoverBlip,
    onUnlockAudio,
  });

  if (!open) return null;

  const focused = entries[selectedIndex] ?? entries[0];

  return (
    <div className="title-screen" role="region" aria-label="Drone Courier Title Menu">
      <div className="title-shell">
        <div className="title-left">
          <div className="title-brand">
            <div className="title-kicker">FPV QUAD DELIVERY SIM</div>
            <h1 className="title-logo">DRONE COURIER</h1>
            <div className="title-meta-row">
              <span className="title-tag">v{version}</span>
              <span className="title-tag">SECTOR {seed}</span>
              <span className="title-tag">{backend.toUpperCase()} CORE</span>
              {!worldReady && <span className="title-tag warn">{loadingStage}</span>}
            </div>
          </div>

          <nav className="title-nav" aria-label="Main Menu">
            {entries.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-disabled={item.disabled ? 'true' : undefined}
                  className={`menu-item ${isSelected ? 'selected' : ''} ${item.disabled ? 'disabled' : ''}`}
                  onMouseEnter={() => {
                    onUnlockAudio();
                    if (selectedIndex !== idx) {
                      setSelectedIndex(idx);
                      onHoverBlip();
                    }
                  }}
                  onFocus={() => {
                    if (selectedIndex !== idx) {
                      setSelectedIndex(idx);
                    }
                  }}
                  onClick={() => activateEntry(idx)}
                >
                  <span className="menu-item-left">
                    <span className="menu-caret" aria-hidden="true">
                      {isSelected ? '>' : ' '}
                    </span>
                    <span className="menu-item-label">{item.label}</span>
                  </span>
                  {item.badge && <span className="menu-badge">{item.badge}</span>}
                </button>
              );
            })}
          </nav>

          <div className="title-footer-bar">
            <span className="title-controls-hint">
              NAV: ARROWS / WASD + ENTER | GAMEPAD: D-PAD + A
            </span>
            <button
              type="button"
              className={`hud-btn ${audioMuted ? '' : 'active'}`}
              onClick={() => {
                onUnlockAudio();
                onToggleMute();
              }}
            >
              {audioMuted ? 'AUDIO: MUTED' : 'AUDIO: ON'}
            </button>
          </div>
        </div>

        <aside className="title-right" aria-live="polite">
          <div className="title-info-card">
            <div className="title-info-hdr">
              <span className="hud-label">SELECTED MODULE</span>
              <span className="title-info-name">{focused.label.toUpperCase()}</span>
            </div>
            <p className="title-info-desc">{focused.summary}</p>

            {focused.id === 'hangar' ? (
              <div className="hangar-preview">
                <div className="hangar-preview-hdr">
                  <span>PLANNED UPGRADE CATEGORIES</span>
                  <span className="menu-badge">COMING SOON</span>
                </div>
                <div className="hangar-cat-list">
                  {HANGAR_CATEGORIES.map((cat) => (
                    <div key={cat.name} className="hangar-cat-row">
                      <div className="hangar-cat-name">{cat.name}</div>
                      <div className="hangar-cat-detail">{cat.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="title-telemetry-note">
                <div className="note-row">
                  <span className="hud-label">PHYSICS</span>
                  <span>Deterministic fixed-step 500 Hz</span>
                </div>
                <div className="note-row">
                  <span className="hud-label">INPUT</span>
                  <span>Keyboard &amp; Mode 2 Gamepad</span>
                </div>
                <div className="note-row">
                  <span className="hud-label">HANGAR</span>
                  <span>Coming soon: Propulsion, Battery, Airframe, Avionics</span>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
